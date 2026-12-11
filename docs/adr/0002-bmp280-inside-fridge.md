# ADR 0002: BMP280 inside the fridge, powered from a GPIO

**Status:** Accepted (replaces the DS18B20 in the proposal)

## Context
The first BMP280 position, on the inside of the door, read warmer than the middle of the fridge. On its long cable the BMP280 also locked up now and then, and only cutting its power cleared it. Restarting the ESP32 did not.

## Decision
- Use a BMP280 on the same I²C bus as the MPU6050 in place of the DS18B20.
- Run its cable through the door hinge to the back of the middle compartment. Keep the ESP32 outside on the door.
- Power the BMP280 from GPIO25 instead of 3V3. When it stops answering or returns bad values, the firmware power-cycles it.
- Keep a `DOOR_OFFSET_C` constant in `config.h` for correcting against a reference thermometer.

## Consequences
- Readings reflect the fridge interior, not the door surface.
- The sensor recovers on its own after a lock-up, and each recovery is counted.
- A GPIO can only supply a small current. That is enough for a BMP280, but don't move other parts onto that pin.
- The cable through the hinge can wear over time. Check it in the hardware checklist.
