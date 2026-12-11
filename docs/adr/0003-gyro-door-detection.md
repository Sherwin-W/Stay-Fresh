# ADR 0003: Door state from a gyro with button calibration; reed switch optional

**Status:** Accepted

## Context
We had an MPU6050 and no reed switch. An accelerometer can't tell open from closed on a vertical hinge, because gravity points the same way in both positions, so only the gyro's rotation rate is useful.

## Decision
- Integrate the MPU6050 gyro at 50 Hz (±1000 dps) to estimate the door angle.
- At boot, average 100 samples for the gyro offset, then run a four-press button calibration (open, close, open, close) that learns the hinge axis and normal open angle.
- Use hysteresis so the door counts as closed at ≤5° and open above 7°. Clamp drift at −3°.
- Report the door as `unknown` instead of `closed` when the sensor is missing or uncalibrated. An unknown door never starts an alarm.
- Pressing the button after calibration re-zeroes the angle. A reed or Hall sensor on GPIO33 is supported behind `USE_REED_SWITCH`, but it is compile-tested only.

## Consequences
- No extra hardware is needed. It also works on doors where a magnet won't fit.
- Gyro drift builds up, so over long runs a closed door can read open until someone presses the button. This is the main reliability limit.
- Fitting the reed switch is the fix if this goes to production.
