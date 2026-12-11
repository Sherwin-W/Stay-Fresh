# Test plan: Stay Fresh

How to check that Stay Fresh works, from code-only tests up to a 72-hour unattended run. Run the levels in order: each assumes the one before it passed.

Paths are relative to the `Stay-Fresh/` project folder.

| Level | What it covers | Needs hardware? | Time |
|---|---|---|---|
| 1. Firmware logic | Door, calibration and alert decisions in `door_logic.h` | No | 1 min |
| 2. Dashboard | Data handling and UI states | No | 2 min |
| 3. Bench | Each sensor, button, buzzer and OLED on the real board | Yes | 30 min |
| 4. End to end | Device → Supabase → dashboard, including outages | Yes + Supabase | 30 min |
| 5. Reliability | 72 hours unattended on a real fridge | Yes + Supabase | 72 h |

---

## 1. Firmware logic tests (no hardware)

All decision logic lives in `include/door_logic.h` with no hardware calls, so it compiles and runs on a laptop with fake gyro and temperature data.

```sh
./tools/native_tests/run.sh
```

**Pass:** the last line reads `N checks, 0 failed` (507 checks at the time of writing).

Covers: gyro bias averaging, the four-press calibration and its rejection of bad presses, the 5° / 7° open-close thresholds, the −3° clamp, drift handling, missed samples, door-alarm start and stop (including the manual reset), button debouncing, `unknown` state handling, and the temperature monitor (rising and too-warm alerts).

> **GCC note:** the script compiles with `-Werror`. The `CHECK` macro uses an empty `printf` format, which GCC 13 warns about, so `run.sh` passes `-Wno-format-zero-length` to keep Linux builds working.

## 2. Dashboard tests (no hardware)

```sh
cd dashboard
npm install
npm test          # unit and component tests (Vitest)
npm run build     # typecheck + production build (needs .env.local only to run, not to build)
```

**Pass:** all tests green (29 at the time of writing) and the build finishes with no type errors.

Covers: loading with no sign-in, empty and missing data, failed loads keeping old data, `unknown` door never shown as closed, missing temperature never shown as 0, live / delayed (15–60 s) / stale (>60 s) labels, alarm banner only on fresh data, door timeline, the 15 min–72 h ranges, the dashboard's temperature alert rules in `derive.ts`, and `?demo=1` never touching Supabase.

Manual check: open `http://127.0.0.1:5173/?demo=1` and confirm the layout at desktop width and on a phone-width window.

## 3. Bench tests (hardware, no fridge needed)

Flash the firmware (`pio run -t upload`), open the serial monitor at 115200 baud (`pio device monitor`), and record pass/fail for each step.

| # | Step | Pass when |
|---|---|---|
| 3.1 | Power on, hold the board still | "Measuring gyro offset…" finishes in about 2 s, then "Calibration round 1 of 2" and the OPEN prompt appear |
| 3.2 | Calibrate: open, close, open, close, pressing the button each time | Each press is confirmed at once ("Saved movement: N degrees"); "Calibration complete!" and angle 0 |
| 3.3 | Send `c`, then calibrate but only half-close on one press | "Calibration movements were inconsistent" with a reason; calibration restarts from the gyro offset |
| 3.4 | Open slowly (~10 s to 60°) | Angle tracks; door goes `open` above 7° |
| 3.5 | Open and close fast (<1 s each) | Both events detected; angle returns to ≤5° |
| 3.6 | Open about 15°, then leave ≤5° ajar | `open` at 15°, `closed` at ≤5° |
| 3.7 | Hold open and wait | "BUZZ!" and **buzzer beeps at 20 s**; stops within 1 s of closing ("Door closed: alarm reset."); timer restarts next opening |
| 3.8 | Press the button with the door closed | Angle re-zeroes; serial prints "Closed reference reset: 0 degrees (estimate was X)" |
| 3.9 | Pull the MPU6050 SDA wire for a few seconds, then reconnect | "WARNING: MPU6050 stopped responding" and door `unknown` (never `closed`); "MPU6050 responding again" after reconnecting |
| 3.10 | Pull the BMP280 power wire (GPIO25), then reconnect | Temperature shows `--`; "BMP280 stuck: power-cycling it" repeats every 3 s (30 s after three failures); readings return after reconnecting |
| 3.11 | Watch the OLED through 3.4–3.10 | Shows door state, temperature and alerts matching the serial log |

## 4. End-to-end tests (hardware + Supabase)

Set up first: migration 002 applied (001 too if testing extended upload), `include/secrets.h` filled in, `dashboard/.env.local` set, dashboard running with `npm run dev`. In the default upload mode nothing is sent until calibration finishes, so calibrate first.

| # | Step | Pass when |
|---|---|---|
| 4.1 | Boot with Wi-Fi up, then calibrate | Serial shows "Supabase signed in." and the status line reads `Supabase OK sent=N`; a new row in `fridge_readings` every ~5 s |
| 4.2 | Open the door | Rows every ~1 s while open; dashboard shows `open` within ~3 s |
| 4.3 | Close the door | A row arrives immediately; dashboard shows `closed` and the open duration |
| 4.4 | Turn the Wi-Fi access point off for 2 minutes, opening the door during it | Buzzer still sounds at 20 s; dashboard goes delayed at 15 s, stale at 60 s |
| 4.5 | Turn the access point back on | Device reconnects without a reboot; uploads resume; dashboard goes live |
| 4.6 | Warm the BMP280 (hand or warm water bag) with the door closed, or lower the thresholds for the test | Dashboard shows "rising" once the 10-min trend reaches +1 °C; OLED shows `TEMP RISING` after a rise over 0.3 °C between 5-min averages 15 min apart; "too warm" on both after an hour above 4 °C |
| 4.7 | With the publishable key only, try to insert a row (Supabase REST or SQL as `anon`) | Rejected (anon has only SELECT) |
| 4.8 | With the publishable key, read rows for `fridge-05`, then for another `device_id` | `fridge-05` rows return; the other returns nothing |

## 5. Reliability test (72 hours unattended)

**Setup:** device calibrated on the fridge, plugged into the wall, Wi-Fi on the home network, nobody touching the device or the code.

**Measure, from `fridge_readings`:**
- **Uptime:** share of the 72 hours with telemetry arriving. A gap over 60 s, or a reboot, ends an active period.
- **Messages:** rows expected (one every 5 s, more while the door is open) against unique rows received.
- **Every gap:** start, end, duration and cause.
- **Current draw:** measured at the USB input with an inline USB meter.

**Pass (service levels from the final report):**

| Measure | Target |
|---|---|
| Telemetry coverage | ≥ 99% over 72 h |
| Delivery during active periods | ≥ 99% of unique readings |
| Local alarm | Sounds within 1 s of the 20 s limit, with or without Wi-Fi |
| Dashboard freshness | Delayed at 15 s, stale at 60 s |

**Last result (Nov 26–29, 2026):** coverage 98.11% (22 breaks, longest 18 min 37 s, all suspected Wi-Fi drops), estimated delivery 99.70%. Coverage missed the target. Current was not measured. Full analysis is in the final report.

**To make the next run exact:**
- Set `CLOUD_SEND_EXTENDED 1` (after migration 001) so every row carries a boot ID and sequence number. Missing readings can then be counted instead of estimated.
- Log the Wi-Fi status and reset reason on the device, so each gap has a recorded cause.

## Known gaps in testing

- Long-term gyro drift on a real door has not been measured over days.
- The reed switch option (`USE_REED_SWITCH`) compiles but has never been tested on hardware.
- Readings lost during an outage are not replayed; only the last 8 queued readings survive.
- The device and dashboard temperature alerts use different rules. Each set is tested on its own (level 1 for the device, `derive.test.ts` for the dashboard), but nothing checks that they agree on real data.
