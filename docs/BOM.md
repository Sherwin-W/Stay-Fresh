# Bill of materials: Stay Fresh (one device)

Prices are typical single-unit hobby prices (USD) and should be checked before ordering. The 1,000-pc column is bare parts only. The report's production readiness section uses separate per-unit allowances that add enclosure, wiring and assembly: $30 at 100 units and $22 at 1,000.

| #   | Part                                       | Qty  | Notes / connection                              | Unit price (1 pc) | Est. at 1,000 pcs |
| --- | ------------------------------------------ | ---- | ----------------------------------------------- | ----------------- | ----------------- |
| 1   | ESP32 dev board (ESP32-DevKit, `esp32dev`) | 1    | Main controller, Wi-Fi                          | ~$8               | ~$3 (bare module) |
| 2   | BMP280 module                              | 1    | I²C 0x76/0x77, SDA 21 / SCL 22, VCC from GPIO25 | ~$2               | ~$0.80            |
| 3   | MPU6050 module                             | 1    | I²C, mounted rigidly on the door                | ~$3               | ~$1               |
| 4   | SSD1306 128×64 OLED (SPI)                  | 1    | CS 5, DC 16, RST 17, SCK 18, MOSI 23            | ~$5               | ~$2               |
| 5   | Tactile push button                        | 1    | GPIO32, internal pull-up                        | ~$0.20            | ~$0.03            |
| 6   | Passive buzzer                             | 1    | GPIO27, LEDC channel 4, 2 kHz tone              | ~$0.50            | ~$0.15            |
| 7   | Breadboard                                 | 1    | Prototype only; a PCB replaces it at volume     | ~$3               | ~$1 (PCB)         |
| 8   | Jumper wires                               | ~20  |                                                 | ~$2               | (on PCB)          |
| 9   | 4-wire cable for the BMP280                | ~1 m | Runs through the door hinge                     | ~$1               | ~$0.30            |
| 10  | USB wall adapter (5 V) + USB cable         | 1    | Powers the ESP32 from an outlet                 | ~$6               | ~$2               |
|     | **Total**                                  |      |                                                 | **~$31**          | **~$10**          |

Not fitted: reed switch or Hall sensor on GPIO33 (optional, see ADR 0003), about $1.
