# ADR 0004: All alert decisions run on the ESP32

**Status:** Accepted

## Context
An open door or a warming fridge matters most when the network may be down, such as during a power or internet outage.

## Decision
The firmware decides every alert itself:
- **Door open:** the buzzer sounds after 20 s open (`DOOR_OPEN_LIMIT_MS`).
- **Temperature rising:** with the door closed, readings are averaged into 5-minute buckets. An alert fires if the newest bucket is more than 0.3 °C above the one 15 minutes earlier.
- **Too warm:** above 4 °C for an hour, clearing 0.3 °C below the limit.

Temperature alerts show on the OLED and the dashboard but don't sound the buzzer. The dashboard repeats the temperature checks in `derive.ts` for display.

## Consequences
- Alerts work with no Wi-Fi or Supabase.
- The logic in `door_logic.h` has no hardware calls, so it is unit-tested on a laptop (`tools/native_tests`).
- The thresholds live in two places, `config.h` and `derive.ts`, and have to be kept in step by hand.
