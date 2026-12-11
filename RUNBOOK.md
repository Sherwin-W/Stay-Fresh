# Runbook: Stay Fresh

What to do when Stay Fresh stops reporting, alarms when it shouldn't, or reads wrong. Written for whoever is on call for the device, which for a pilot is the team member who set it up.

Paths are relative to the `Stay-Fresh/` project folder.

## Quick health check

1. Open the dashboard (`cd dashboard && npm run dev`, then http://127.0.0.1:5173).
2. Read the status label:
   - **Live** (data under 15 s old): healthy.
   - **Delayed** (15–60 s): usually a brief Wi-Fi drop. Wait a minute.
   - **Stale / last known** (over 60 s): follow "Dashboard is stale" below.
3. Check the OLED on the fridge. It shows temperature, door and alarm state, Wi-Fi, and the last upload result and its age. If temperature and door state look current, the device is fine and the problem is between it and Supabase.

The temperature alerts are computed separately on the device and on the dashboard with different rules (below), so one can show an alert while the other doesn't.

## Alerts and what they mean

| Alert | Where | Meaning | First action |
|---|---|---|---|
| Buzzer sounding | Device | Door open more than 20 s | Close the door. If it is already closed, see "False door-open alarm". |
| Too warm (`TEMP >4C 1HR`) | OLED | Above 4 °C (plus `DOOR_OFFSET_C`) for an hour; clears below 3.7 °C | Check the fridge is running and the door seals. Move perishables if it keeps rising. |
| Too warm | Dashboard | Above 4 °C continuously for an hour | Same as above. |
| Temperature rising (`TEMP RISING`) | OLED | Warming more than 0.3 °C over 15 min with the door closed | Check the door is fully shut, the fridge is running, and the vents aren't blocked. |
| Temperature rising | Dashboard | Trend of +1 °C or more over the last 10 min | Same as above. Shortly after a long door opening this can be normal recovery. |
| Stale data | Dashboard | No readings for 60 s | See "Dashboard is stale". |

## Incidents

### Dashboard is stale

1. **Note the time** of the last reading before you change anything. Don't restart yet.
2. **Look at the OLED.**
   - **Blank:** the device has no power. Check the outlet, the USB block and the cable. When it comes back, recalibrate (below).
   - **Showing a calibration screen:** the device rebooted. In the default upload mode nothing is uploaded until calibration finishes, so recalibrate (below).
   - **Showing readings:** the device is running but not uploading. Go to step 3.
3. **Check Wi-Fi.** Is the home network up? Has its password changed? If the password changed, update `WIFI_PASSWORD` in `include/secrets.h` and reflash.
4. **Check the serial log** (`pio device monitor`, 115200 baud). The `[status]` line every 5 s summarises Wi-Fi and Supabase. Look for:
   - `Supabase paused (finish calibration)`: the door state is unknown, so uploads are held. Recalibrate.
   - `Waiting for clock synchronization...` that never clears: NTP is blocked on this network. TLS can't start without the time.
   - `Supabase sign-in/refresh failed: 400`: wrong device email or password. Check `include/secrets.h` against the Supabase Auth user.
   - `Supabase upload failed: 401`: the session token was rejected; the device signs in again by itself. If it repeats, check the device account.
   - `Supabase upload failed: 403` followed by "Check table grants and RLS policies.": an insert policy was changed or dropped. Re-check the policies on `fridge_readings`.
   - A negative code with `Network error:` (for example connection refused): TLS or network failure. If Wi-Fi is fine, Supabase's certificate chain may have changed. Update `certs/roots.pem` (commands at the bottom of `platformio.ini`) and reflash.
   - Repeated timeouts or `WiFi unavailable; sensors keep running.`: Wi-Fi is weak where the fridge is. Try moving the access point, or test with a phone hotspot.
5. **Check Supabase** in its dashboard: the project isn't paused (free-tier projects pause after a week idle) and the service status is normal.
6. **Last resort:** power-cycle the device by unplugging it for 10 s. It reconnects by itself, but it loses its calibration and won't upload until you recalibrate.

**Recovered when:** three new readings arrive in a row, the dashboard shows Live, and opening and closing the door updates the dashboard and stops the buzzer.

### False door-open alarm (buzzer with the door shut)

Gyro drift: the estimated angle crept above 7° while the door sat closed.

1. Make sure the door really is fully closed.
2. Press the button once. The angle re-zeroes and the alarm stops.
3. If it comes back within hours, check the breadboard is firmly attached to the door, then recalibrate.

### Door shows `unknown`

The MPU6050 isn't answering, or the device isn't calibrated. The OLED shows `UNKNOWN`. The dashboard only shows `unknown` with extended upload (`CLOUD_SEND_EXTENDED 1`); in the default mode, uploads stop instead and the dashboard goes stale.

1. If it just rebooted, recalibrate.
2. If the OLED shows `ERROR / No MPU`, the MPU6050 wasn't found at boot. Check its wires and reboot.
3. Otherwise, check the MPU6050 wires (SDA GPIO21, SCL GPIO22). Readings come back on their own once it answers again. The angle stays `degraded` until you press the button with the door closed.

### Temperature missing or stuck

1. The firmware power-cycles the BMP280 automatically (serial: `BMP280 stuck: power-cycling it`; OLED: `BMP: power cycle`). It retries every 3 s, then every 30 s after three failures. Wait a minute.
2. If it doesn't recover, check the 4-wire cable where it passes through the door hinge for breaks or pinching. Its power wire must go to GPIO25, not 3V3, or the power cycle does nothing.
3. If the BMP280 wasn't found at boot (`BMP280 not found.`), the firmware doesn't try to recover it. Fix the wiring and reboot.
4. If readings return but look wrong, compare against a fridge thermometer and adjust `DOOR_OFFSET_C` in `include/config.h`. This moves only the device's alert limit; the dashboard's 4 °C limit stays fixed.

## Routine procedures

### Recalibrate the door

Needed after every power loss or reboot, or after moving the device.

It starts by itself at boot. To redo it without rebooting, send `c` on the serial monitor.

1. Start with the door closed and keep it still for about 2 s while the gyro offset is measured.
2. Follow the OLED (`CALIBRATE step N/4`) or serial prompts: open the door to its normal angle, hold it still, and press; close it, hold, and press; then do both again.
3. Confirm "Calibration complete!" and the door shows `closed` at about 0°. If it prints "Calibration movements were inconsistent", it starts over from step 1 by itself.
4. Open and close once to check.

### Rotate credentials

Do this if the device is lost, a laptop with `secrets.h` is shared, or any password has been exposed.

1. In Supabase Auth, reset the device account's password.
2. Change the Wi-Fi password if it was exposed.
3. Update `include/secrets.h` and reflash. Never commit that file. It is git-ignored, so `git status` should not list it.
4. Confirm the device signs in and readings resume.

## After every incident

Log it: the start and end of the gap, the recovery time, the readings lost, and the cause. Record a cause only when a log backs it up, such as the serial output, the router log or Supabase logs. Otherwise write "unknown".

## Escalation

- An alarm nobody can silence, or a fridge confirmed warm: tell the household right away so they can save the food. Fixing the monitor comes second.
- Supabase down, or several devices failing at once: check the shared network and Supabase first, before visiting each fridge.
