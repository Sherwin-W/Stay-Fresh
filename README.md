# Stay-Fresh: ESP32 fridge-door monitor (UCI CS244P)

An ESP32 on a refrigerator door reads temperature every 5 s, estimates door rotation with an MPU6050 gyro, sounds a buzzer if the door stays open too long, shows status on an SPI OLED, and uploads snapshots to Supabase. A localhost React dashboard shows them.

All code lives in `Stay-Fresh/`; paths below are relative to that folder. Operations and testing are covered in [RUNBOOK.md](RUNBOOK.md) and [TEST_PLAN.md](TEST_PLAN.md).

```
include/config.h         all pins, thresholds, feature flags (edit alarm time here)
include/door_logic.h     ALL decision logic, no hardware calls (unit tested on a laptop)
src/main.cpp             hardware glue: I2C, button, buzzer, BMP280 power, serial, snapshots
include/cloud_upload.h   FreeRTOS network task, Supabase auth + batched insert
include/oled_ui.h        SSD1306 SPI OLED status screen
include/secrets.h        YOUR credentials (git-ignored). Template: secrets.example.h
certs/roots.pem          CA roots embedded in the firmware for TLS to Supabase
tools/native_tests/      host-side tests for door_logic.h
supabase/migrations/     001_additive_telemetry.sql, 002_public_read.sql
supabase/proposals/      device_sharing.sql (NOT applied; optional design)
dashboard/               React + TypeScript + Vite
```

## ⚠ Security first
* **Rotate** the Wi-Fi password and the device-account password: they were shared in chat, and `include/secrets.h` content was printed into an AI-session transcript while this work was done.
* `include/secrets.h` was previously *not* in `.gitignore`; it is now. Run `git status` before committing and make sure it is not listed. If it was ever committed, rotate and purge history.
* The browser only ever uses the **publishable** key. Never put a service-role/secret key in `dashboard/`.

## Firmware

```bash
pio run                                   # compile (core 2.x, espressif32@^6.9.0)
pio run -t upload && pio device monitor   # flash + 115200 baud
./tools/native_tests/run.sh               # logic tests, no hardware needed (507 checks)
```

Before the first build, copy `include/secrets.example.h` to `include/secrets.h` and fill in Wi-Fi, Supabase URL, publishable key, device account and `DEVICE_ID`.

### Startup / calibration (Serial Monitor, 115200)
The simple, button-guided process. There are no stability gates, settling delays or automatic restarts.

1. **Gyro offset.** Door closed, "reasonably still". The firmware averages `BIAS_SAMPLES` = 100 gyro samples (about 2 s). Perfect stillness is not required and this step never restarts or warns; if you bumped it, send `c` to redo.
2. **OPEN** the door to your normal open position. *Hold it still, then press Button 1.* The movement is saved the instant the (debounced) press is seen.
3. **CLOSE** the door completely. *Hold it still, then press Button 1.* Saved immediately.
4. Repeat 2-3 once more: four presses in total.
5. Exactly the reference check: `direction = m0 - m1 + m2 - m3`, `axis = direction/|direction|`. Rejected (specific reason printed, then calibration restarts from step 1, so leave the door closed) if: a non-finite value, `|direction| < 1`, any movement projects under 10° (`CAL_MIN_MOVE_DEG`), or any is more than 40 % from the average (`CAL_MAX_DEVIATION`). Normal open angle = (open1 + open2) / 2.
   While calibrating, the reference's stillness rule applies: if the gyro reads under 1.5 dps for 1 s, that rotation is ignored and the offset is slowly re-learned. The gyro runs at ±1000 dps (register 0x1B = 0x10, divisor 32.8).
6. After the final closing press the angle is set to **0°** and monitoring starts.

Angle integration is continuous (also during the calibration movements). Failed MPU reads are skipped and never counted as samples.

**Button 1 after calibration** sets the closed reference to 0° and (in gyro mode) resets the alarm and its timer. **Press it only when the door is physically closed.** It is your assertion, not a measurement. With the reed switch enabled the contact, not the button, decides open/closed and the alarm.
Send `c` over Serial any time to recalibrate without reflashing.

> History: a stricter calibration (rolling stability windows, trimmed mean, settle delays, tighter open/close consistency) was tried and removed because it was too hard to complete by hand. This simple process accepts what the stricter one rejected, e.g. open/close of 64.7° / 47.1° / 84.4° / 71.9° passes. That is more convenient, **not more accurate**. The calibration is now the original reference version again.

### What this does NOT fix: gyro drift
This restores an easier workflow; it does not reduce drift. Averaging 100 samples only gives an approximate offset (a bump or tremor adds error), and any residual offset is integrated into the angle. The angle and the gyro-based open/closed state are **estimates**; expect them to wander, and a closed door may read open (alarm stuck on) until you press Button 1 on a closed door.
Still in place from earlier work, and unchanged by this calibration: the 5° closed / 7° open hysteresis (not widened to hide drift), the −3° frame clamp, drift-labelled telemetry, missed-sample accounting, and bias refinement during carefully detected still periods **after** calibration completes (it is not active during calibration). The angle is never zeroed just because motion stops. The only reliable closure signal is the optional reed/Hall sensor below.

### States (never silently "closed")
| Thing | Values |
|---|---|
| Door state | `closed`, `open`, `unknown` (not calibrated, or MPU6050 not answering, or reed not yet read) |
| Closure source | `estimated` (gyro angle fell inside 5°), `manual` (you pressed the button on a door you say is closed), `reed` (independent contact), `none` |
| Angle quality | `none`, `estimated`, `degraded` (missed samples / sensor loss since the last zero) |
| Calibration | `warmup`, `bias`, `awaiting_moves`, `calibrated`, `fault` |

An `unknown` door never starts an alarm; an already-open door whose sensor then fails keeps its timer and alarm (fail-safe).

### Drift handling: what it does
* Real timestamps (`micros()`), not an assumed 20 ms. Gaps 60–250 ms are integrated and counted as missed samples; gaps > 250 ms are **not** integrated and mark the angle `degraded`; no good read for 1 s → sensor invalid (door `unknown`), with MPU re-initialisation attempts.
* Light smoothing (EMA) only. No blanket dead-band, so slow openings aren't discarded.
* **Bias refinement** only inside a 3 s block where every axis is quiet (σ ≤ 0.2 °/s), no sample strays > 2.5 °/s from the bias, the block mean is within 1.5 °/s, and total change stays within 3 °/s of the original calibration. The drift accumulated during that stationary block is subtracted from the angle. *Limit:* a door creeping slower than 1.5 °/s for 3 s is indistinguishable from bias and would be absorbed; human door motion is much faster.
* The frame stops the door at 0°, so the estimate is clamped at −3°. This is a physical limit, not "zero whenever still".
* **Stationary never means closed.** The angle is zeroed only by the button (manual) or the reed switch.

### What software alone can NOT guarantee
A gyro integrates a rate: error accumulates, and the accelerometer cannot fix yaw about a vertical hinge (gravity is the same open or closed). Without an independent sensor, a long enough session *will* drift: a closed door may read open (alarm stuck on) or an open door closed. Mitigations above shrink and label this; only the reed/Hall sensor removes it. With the reed enabled the gyro is just an approximate angle that is reset to 0 on every verified closure.

### Optional reed switch / Hall sensor
Pin map in use: GPIO21/22 (I²C), 32 (button), 27 (buzzer), 25 (BMP280 power), 5/16/17/18/23 (OLED SPI). **Recommended: GPIO33**: input-capable, internal pull-up, not a boot-strap pin, free.

* **Reed switch (recommended, simplest):** it's a dry contact. One lead → GPIO33, other lead → GND. The ESP32's internal pull-up (to 3.3 V) is enabled in software, so there is **no voltage-compatibility issue** and no resistor needed. A 100 nF capacitor across the contacts helps with long wires. Magnet on the door, reed on the frame so the contact is **closed when the door is closed** (LOW = closed). Test with a multimeter; mount away from the door-gasket magnets.
* **Hall sensor:** use a digital, open-drain/open-collector part rated for **3.3 V supply** (check the datasheet; e.g. many A3144 modules need 4.5 V+). Power it from 3.3 V, output → GPIO33 with the internal pull-up (or an external 10 kΩ to 3.3 V), and make sure the output is LOW at the magnet. **Never feed a 5 V output directly into an ESP32 pin.**
* Enable: set `USE_REED_SWITCH 1` in `include/config.h` (or `-DUSE_REED_SWITCH=1`). The contact is debounced 50 ms; closed contact → closed, angle := 0, alarm stops; open contact → open. A broken wire reads as "open" (fail-safe: alarm rather than silence). A door ajar by a few mm may still hold the contact closed depending on magnet gap.
* *Compile-verified only*; not wired or tested on hardware.

### Cloud upload
* Runs in its own task. Wi-Fi/Supabase failure never blocks the gyro, alarm or buzzer.
* Best-effort telemetry, not a durable log. `received_at` is server arrival time.
* The queue holds up to 8 readings; anything waiting goes out in one batched request. If it fills, the oldest reading is dropped.
* **Legacy schema (default, `CLOUD_SEND_EXTENDED 0`):** only the original columns. Door `unknown` snapshots are *not uploaded* (the boolean cannot express unknown), so nothing is uploaded until calibration finishes after every boot. The serial status line then reads `Supabase paused (finish calibration)`.
* **Extended (`CLOUD_SEND_EXTENDED 1`):** adds boot id, sequence number, device-clock `measured_at`, door state, closure source, calibration state, angle quality, sensor validity, missed samples, bias adjustments, reed state. **Apply the migration first.**

```sql
-- Supabase SQL editor: paste supabase/migrations/001_additive_telemetry.sql
```
Then set `CLOUD_SEND_EXTENDED 1` and reflash. The migration is additive/nullable, leaves RLS and policies alone, and the dashboard works before and after.

## Dashboard (localhost)

```bash
cd dashboard
cp .env.example .env.local      # then edit: VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY (VITE_DEVICE_ID optional)
npm install
npm run dev                      # http://127.0.0.1:5173  (bound to localhost only)
npm test                         # 29 tests (Vitest)
npm run build                    # typecheck + production build
```
`http://127.0.0.1:5173/?demo=1` opens an isolated, clearly bannered **demo mode** with synthetic data; it never queries Supabase. If Supabase isn't configured, the start screen also offers a demo link.

**No sign-in:** the dashboard uses only the publishable (anon) key and reads without logging in. That requires `supabase/migrations/002_public_read.sql` (read-only anon SELECT limited to `fridge-05`); apply it in the Supabase SQL editor or the dashboard shows a load error. Anyone with the dashboard URL/key can read this device's readings; writes still need the device account (the firmware signs in).

Data: chart ranges are 15 min, 1 h, 6 h, 12 h, 24 h and 72 h. The dashboard always loads at least 65 minutes (the 1-hour temperature alert needs it), paging backwards newest-first at 1000 rows per page up to 120,000 rows, enough for 72 h. After that, one incremental request every 1.5 s that never overlaps the previous one and pauses while the tab is hidden. Errors keep the last data and show a banner. If the cap is hit, a "Showing the newest N readings only" note appears.
Display rules: no reading ≠ 0; "unknown" is never shown as "closed"; data older than 60 s is labelled **stale/last known** (and 15–60 s "delayed"); stale telemetry is never attributed to Wi-Fi specifically; open duration is the value at the last report, not extrapolated; history is built from snapshots (every 5 s, every 1 s while the door is open, and immediately on each door/alarm change) and says short events can be missed. The dashboard is read-only: no remote buzzer/reset (that would need a designed, authenticated command channel).

Temperature honesty: the BMP280 measures **where it is mounted**. On the outside of the door it reads the room/door-surface air, *not* the fridge interior. For interior readings, put the sensor (or a probe on a thin cable) inside, away from the door gasket and cooling vent, and keep the ESP32 outside; the gyro still must be rigidly on the door.

## Verification status (be precise)
| Item | Status |
|---|---|
| Firmware compiles (default, reed on, extended on) | ✅ `pio run`, no errors |
| Logic: 100-sample bias average, the four-press calibration flow and its basic checks, drift/adaptation, gaps, alarm transitions (incl. manual reset stops alarm), debouncing, state resolution, temperature monitor | ✅ 507 host-side checks on *simulated* data |
| Dashboard typecheck, build, 29 tests (no sign-in, empty, stale, missing temp, unknown door, alarm banner, fetch error, demo isolation, ranges, temperature alerts) | ✅ |
| Layout at desktop and 390 px, dark mode | ✅ viewed via headless Chrome (demo data) |
| Anon access after migration 002: read limited to `fridge-05`, writes denied | ⬜ not re-verified with a live request since 002 |
| Extended inserts; migration 001 | ⬜ not run (needs your approval) |
| **Any behavior on real hardware** (sensor noise, real drift, buzzer, button, reed, Wi-Fi loss) | ⬜ **not tested** |

Threshold values in `config.h` are engineering estimates from simulation, not tuned on your sensor.

### Bench test switch
`cfg::TEST_TEMP_ONLY` in `include/config.h` (default `false`). Set to `true` to upload temperature snapshots without a fridge/door/calibration: the door-unknown gating is bypassed and door fields are sent as closed/angle 0. Set back to `false` for real use.

## Hardware test checklist
Record serial output for each. ☐ = pass/fail.
1. ☐ Boot: "Measuring gyro offset…" completes in about 2 s even with the board lightly held, then the OPEN prompt appears.
2. ☐ Calibration: four presses, each acknowledged at once ("Saved movement: N degrees"); then "Calibration complete!" and angle 0. Try closing only partway in one press: the consistency check should reject it and restart calibration from the gyro offset.
3. ☐ Slow opening (~10 s to 60°): angle tracks, door goes `open` past 7°.
4. ☐ Fast opening (<1 s), then fast closing.
5. ☐ Pause mid-swing 5 s, continue: angle continues, no jump; door still `open`.
6. ☐ Partial opening (~15°) and ≤5° ajar: expected open / closed behavior.
7. ☐ Hold the door open 60 s: angle stays put (small drift OK). Bias refinements are silent; with extended upload they show in `bias_adjustments`.
8. ☐ Closure: door returns to ≤5°; "EVENT: Door closed (estimated)"; alarm stops.
9. ☐ Alarm: open and wait: **"BUZZ!" printed once at 20 s**, buzzer sounds (LEDC ch.4, no "LEDC is not initialized"), stops on closure, timer restarts on next opening.
10. ☐ Drift: leave closed 30 min, then open/close 10×: note the angle error at each closure; press Button 1 (door closed) and note "estimate was X deg".
11. ☐ Unplug the MPU6050 SDA wire mid-run: after ~1 s "MPU6050 stopped responding", door `unknown`, no false "closed"; replug: responding again, quality `degraded` until re-zero.
12. ☐ Wi-Fi loss: switch the router/AP off: sensing, alarm and serial keep working; "WiFi unavailable; sensors keep running." only. Restore: reconnects and uploads resume; dashboard goes stale then live again.
13. ☐ Supabase: "Supabase signed in.", then the status line shows `Supabase OK sent=N`; rows visible in the dashboard (with extended mode after migration). Per-upload lines print only with `cfg::LOG_EACH_UPLOAD = true`.
14. ☐ Reed (if installed): wire per above, enable flag; closed/open events within ~50 ms; closure zeroes angle and stops alarm; unplug a wire: reads open.

## Known limitations / remaining work
* Gyro-only closure remains an estimate. Fit the reed/Hall sensor for real reliability.
* Uploads keep only the newest 8 readings; longer outages lose intermediate readings. A durable buffer would need NVS/ring storage + back-fill.
* The MPU6050 offset varies with temperature (fridge-door temperature swings); the adaptive bias helps but is bounded.
* Long ranges load every raw row (up to 120,000); a Postgres view/RPC with time-bucketed aggregates would be lighter.
* Dashboard "age" uses the browser clock vs server `received_at`; a skewed laptop clock skews freshness.
* Realtime subscriptions were deliberately not used (polling is simpler and robust); if wanted, add the table to the `supabase_realtime` publication and unsubscribe on unmount.


## Latency, alerts and OLED (v0.3 changes)
* **Alarm** now starts after **20 s** open (`DOOR_OPEN_LIMIT_MS`).
* **Latency:** the device uploads immediately on every door/alarm change, every 1 s while the door is open or the alarm is on (`TEMP_OPEN_MS`), otherwise every 5 s. The TLS connection is kept open between uploads and the pause between uploads is 150 ms. The dashboard polls every 1.5 s.
* **Temperature alerts** are computed twice, with different rules. Neither makes a sound.
  * **Device** (`TempMonitor` in `door_logic.h`, constants in `config.h`; shown on the OLED and serial): "above 4 °C (`SAFE_MAX_C`) for 1 h" (clears below 3.7 °C), and "rising": while the door stays closed, 5-minute averages are compared 15 minutes apart and a rise over 0.3 °C alerts. Opening the door restarts the trend.
  * **Dashboard** (bottom of `dashboard/src/lib/derive.ts`; needs the dashboard open): "above 4 °C continuously for 1 h" (a dip to 4 °C or below, or a data gap over 2 min, restarts the hour) and "rising" (fitted trend of at least +1 °C over the last 10 min, any door state).
  * `DOOR_OFFSET_C` shifts only the device limit; the dashboard limit is fixed at 4 °C.
* **Uploads are batched:** if a request is slow, readings queue (up to 8) and go out in one request, so door/alarm changes are not overwritten.
* **BMP280 power cycling:** the BMP280's VCC comes from GPIO25. If it stops answering or returns an out-of-range reading, the firmware cuts its power for 0.5 s and re-initialises it, retrying every 3 s, then every 30 s after three failures in a row.
* **OLED:** SSD1306 128x64 **SPI** OLED from the IoT kit, wired as in the 244 labs (CS 5, DC 16, RST 17, SCK 18, MOSI 23; `USE_OLED 0` disables it). Shows temperature, door/alarm, Wi-Fi, upload result and age, calibration steps, and a one-line event log.
