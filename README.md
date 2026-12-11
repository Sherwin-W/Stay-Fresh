# Stay Fresh: ESP32 fridge-door monitor (UCI CS244P)

An ESP32 on a refrigerator door tracks the door angle with an MPU6050 gyro and the fridge temperature with a BMP280 inside. It sounds a buzzer if the door stays open for 20 s, shows status on an SPI OLED, and uploads readings to Supabase. A React dashboard, run locally, shows live and historical data.

All code lives in `Stay-Fresh/`; paths below are relative to that folder.

| Document                               | What it covers                                           |
| -------------------------------------- | -------------------------------------------------------- |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | Logic, dashboard, bench, end-to-end and 72-hour tests    |
| [docs/RUNBOOK.md](docs/RUNBOOK.md)     | What to do when the device stops reporting or misbehaves |
| [docs/adr/](docs/adr/)                 | Architecture decision records (why it's built this way)  |
| [docs/BOM.md](docs/BOM.md)             | Bill of materials and unit cost                          |

```
include/config.h         pins, thresholds, feature flags (edit the alarm time here)
include/door_logic.h     all decision logic, no hardware calls (unit-tested on a laptop)
src/main.cpp             hardware glue: I2C, button, buzzer, BMP280 power, serial, snapshots
include/cloud_upload.h   FreeRTOS network task: Supabase sign-in + batched inserts
include/oled_ui.h        SSD1306 SPI OLED status screen
include/secrets.h        your credentials (git-ignored); template: secrets.example.h
certs/roots.pem          CA roots embedded in the firmware for TLS to Supabase
tools/native_tests/      host-side tests for door_logic.h
supabase/migrations/     000 schema, 001 extended telemetry, 002 public read
dashboard/               React + TypeScript + Vite
```

## Hardware and wiring

Full parts list and costs: [docs/BOM.md](docs/BOM.md).

| Part                      | ESP32 pins                           | Placement                                                                  |
| ------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| MPU6050 gyro              | SDA 21, SCL 22                       | Rigidly on the door                                                        |
| BMP280 temperature        | SDA 21, SCL 22, **VCC from GPIO25**  | Inside the fridge, back of the middle compartment, cable through the hinge |
| SSD1306 128×64 OLED (SPI) | CS 5, DC 16, RST 17, SCK 18, MOSI 23 | On the door                                                                |
| Push button               | GPIO32 to GND (internal pull-up)     | On the door                                                                |
| Passive buzzer            | GPIO27                               | On the door                                                                |
| Power                     | USB, from a 5 V wall adapter         | Outlet near the fridge                                                     |

The BMP280 is powered from GPIO25 so the firmware can power-cycle it if it locks up. It measures the air where it is mounted, so keep it inside the fridge, away from the door gasket and vents.

## Setup

### 1. Supabase

1. Create a Supabase project.
2. In the SQL editor, run `supabase/migrations/000_schema.sql`. It creates `fridge_readings` with Row Level Security, lets the device insert its own rows, and lets owners read theirs.
3. In Authentication, add a user for the device (email + password). This is the device account the firmware signs in as.
4. Run `supabase/migrations/002_public_read.sql`. It lets the dashboard read `fridge-05` without signing in (read-only). Change the device ID in that file if yours differs.
5. Optional: run `001_additive_telemetry.sql` and set `CLOUD_SEND_EXTENDED 1` (see Cloud upload).
6. In the Authentication settings, turn off new user sign-ups once the device account exists.

### 2. Firmware

Requires [PlatformIO](https://platformio.org/).

```bash
cd Stay-Fresh
cp include/secrets.example.h include/secrets.h   # fill in Wi-Fi, Supabase URL, publishable key,
                                                 # device account email/password, DEVICE_ID
pio run                                          # compile (espressif32@^6.9.0, Arduino core 2.x)
pio run -t upload && pio device monitor          # flash, then serial at 115200 baud
./tools/native_tests/run.sh                      # logic tests, no hardware needed
```

### 3. Dashboard

```bash
cd Stay-Fresh/dashboard
cp .env.example .env.local    # fill in VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY
npm install
npm run dev                   # http://127.0.0.1:5173 (localhost only)
npm test                      # Vitest
npm run build                 # typecheck + production build
```

`http://127.0.0.1:5173/?demo=1` opens a clearly labeled demo with synthetic data that never queries Supabase.

## Using it

### Calibration (after every boot)

Watch the OLED or the serial monitor.

1. **Gyro offset.** With the door closed and the board reasonably still, the firmware averages 100 gyro samples (about 2 s). If you bump it, send `c` over serial to redo.
2. **Open** the door to its normal position, hold it still, press the button.
3. **Close** it completely, hold it still, press the button.
4. **Repeat** steps 2–3 once more (four presses in total).
5. The firmware checks the four movements. If one is too small (under 10°) or too different from the others (over 40%), it says why and restarts. Otherwise the angle is set to 0° and monitoring starts.

After calibration, **pressing the button re-zeroes the angle and resets the door alarm and its timer**, so press it only when the door is really closed. Send `c` over serial to recalibrate without reflashing.

### Alerts

| Alert              | Rule                                                           | Shown on                    |
| ------------------ | -------------------------------------------------------------- | --------------------------- |
| Door open          | Open more than 20 s (`DOOR_OPEN_LIMIT_MS`)                     | **Buzzer**, OLED, dashboard |
| Too warm           | Above 4 °C for 1 h; clears below 3.7 °C                        | OLED, dashboard             |
| Temperature rising | Door closed; 5-min averages 15 min apart rise more than 0.3 °C | OLED                        |

The dashboard computes its own temperature alerts in `dashboard/src/lib/derive.ts` with different rules: above 4 °C continuously for 1 h, or a fitted rise of at least 1 °C over 10 minutes in any door state. `DOOR_OFFSET_C` in `config.h` shifts only the device's limit. Temperature alerts never sound the buzzer. Thresholds in `config.h` are estimates and were not tuned on a real sensor.

### States

| Field          | Values                                                                              |
| -------------- | ----------------------------------------------------------------------------------- |
| Door state     | `closed`, `open`, `unknown` (not calibrated, or MPU6050 not answering)              |
| Closure source | `estimated` (gyro angle back within 5°), `manual` (button pressed), `reed`, `none`  |
| Angle quality  | `none`, `estimated`, `degraded` (missed samples or sensor loss since the last zero) |
| Calibration    | `warmup`, `bias`, `awaiting_moves`, `calibrated`, `fault`                           |

An `unknown` door never starts an alarm. A door already open when its sensor fails keeps its timer and alarm.

## How it works

### Door detection and gyro drift

The door angle comes from integrating the gyro's rotation rate at 50 Hz (±1000 dps). The door counts as closed at 5° or less and open above 7°, and the estimate is clamped at −3° because the frame stops the door at 0°. Missed samples are counted, and gaps over 250 ms mark the angle `degraded`. The gyro offset is refined only during long, very still periods.

**Integration drifts.** Over hours, a closed door can slowly read open, so the alarm sticks on until someone presses the button. An accelerometer can't correct this, because gravity points the same way whether a door on a vertical hinge is open or closed. The only real fix is an independent closure sensor (see ADR 0003).

**Optional reed switch (untested).** Wire a reed switch between GPIO33 and GND, magnet on the door, and set `USE_REED_SWITCH 1` in `config.h`. The contact then decides open and closed, and every verified closure re-zeroes the gyro. A broken wire reads as open, so a fault means an alarm rather than silence. A Hall sensor also works if it runs on 3.3 V with an open-drain output. Never feed 5 V into an ESP32 pin. This option compiles but has never been wired or tested.

### Cloud upload

- Runs in its own FreeRTOS task, so Wi-Fi or Supabase failures never block the gyro, alarm or buzzer.
- Sends every 5 s with the door closed, every 1 s while it is open or alarming, and immediately on any door or alarm change. The TLS connection stays open between uploads.
- Up to 8 readings queue and go out in one request. When the queue is full the oldest is dropped. This is best-effort telemetry, not a durable log: long outages lose readings.
- **Default (`CLOUD_SEND_EXTENDED 0`):** sends only the base columns. `door_open` is a boolean and can't say "unknown", so nothing uploads until calibration finishes after each boot (the serial line shows `Supabase paused (finish calibration)`).
- **Extended (`CLOUD_SEND_EXTENDED 1`):** also sends boot ID, sequence number, device-clock time, door state, closure source, calibration state, angle quality, sensor validity, missed samples and reed state. Run migration 001 first, or every insert fails.
- **BMP280 recovery:** if the sensor stops answering or returns an out-of-range value, the firmware cuts its power for 0.5 s and restarts it. It retries every 3 s, then every 30 s after three failures in a row.

### Dashboard

- Polls Supabase every 1.5 s with the publishable key only. Requests never overlap and pause while the tab is hidden. Errors keep the last data and show a banner.
- Chart ranges from 15 min to 72 h. It pages back up to 120,000 rows (enough for 72 h) and says so if that cap is hit.
- Data is **delayed** after 15 s and **stale / last known** after 60 s. A missing reading is never shown as 0, and `unknown` is never shown as closed.
- Read-only: no remote buzzer or reset, which would need an authenticated command channel.

### Bench test switch

Set `cfg::TEST_TEMP_ONLY = true` in `config.h` to upload temperature without a door or calibration (door fields are sent as closed, angle 0). Set it back to `false` for real use.

## Test status

| Item                                                                        | Status                                                                                  |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Firmware compiles (default, reed on, extended on)                           | ✅ `pio run`                                                                            |
| Door, calibration and alert logic                                           | ✅ 507 host-side checks on simulated data                                               |
| Dashboard typecheck, build, 29 tests                                        | ✅                                                                                      |
| Real hardware: door detection, buzzer, button, BMP280 recovery, Wi-Fi loss  | ✅ 72-hour unattended run, Nov 26–29, 2026: 98.11% telemetry coverage, ~99.70% delivery |
| Anonymous access after migration 002 (read `fridge-05` only, writes denied) | ⬜ not re-verified with a live request                                                  |
| Extended mode (migration 001)                                               | ⬜ not run                                                                              |
| Reed switch                                                                 | ⬜ not tested (not fitted)                                                              |

Full test procedures and the bench checklist are in [docs/TEST_PLAN.md](docs/TEST_PLAN.md).

## Security

- `include/secrets.h` and `dashboard/.env.local` are git-ignored. Run `git status` before committing to make sure neither is listed.
- The dashboard only ever uses the **publishable** key. Never put a service-role or secret key in `dashboard/`.
- Anyone with the publishable key, which ships in the dashboard's JavaScript, can read `fridge-05`'s readings. That's fine for a demo. For real use, drop the policy in 002 and require sign-in (see `supabase/proposals/device_sharing.sql`).
- If a Wi-Fi or device-account password is ever shared or exposed, change it and reflash (see [docs/RUNBOOK.md](docs/RUNBOOK.md)).

## Known limitations

- Gyro-only door detection drifts over time. A reed switch would fix it.
- Only the newest 8 readings survive an outage. A durable buffer would need flash storage and back-filling.
- The MPU6050's offset changes with temperature, and the fridge door sees temperature swings. Adaptive bias correction helps but has limits.
- Long dashboard ranges load every raw row. A server-side view with time-bucketed averages would be lighter.
- Dashboard "age" compares the browser clock with the server's `received_at`, so a laptop with a wrong clock shows wrong freshness.
- The dashboard polls instead of using Supabase Realtime, on purpose, because polling is simpler. To switch, add the table to the `supabase_realtime` publication.
