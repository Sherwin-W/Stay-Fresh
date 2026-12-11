# ADR 0005: Frequent batched uploads on a kept-alive connection; no durable buffer

**Status:** Accepted

## Context
The progress report planned one reading every 5 minutes with light sleep between readings. In practice we wanted the dashboard to show door events within a few seconds. Opening a new TLS connection for every request was slow and fragmented the heap.

## Decision
- Upload from its own FreeRTOS task so the network never blocks sensing or the buzzer.
- Send every 5 s with the door closed, every 1 s while it is open or the alarm is on, and immediately on any door or alarm change.
- Keep one TLS connection open between requests. Validate the server with the embedded root-CA bundle (`certs/roots.pem`).
- Queue up to 8 readings and send whatever has piled up as one JSON array. When the queue is full, drop the oldest.
- Power the ESP32 from a USB wall adapter instead of a battery, and don't implement light sleep.

## Consequences
- Dashboard latency is a few seconds.
- The radio stays on, so current draw is far above the progress report's 3.5 mA battery estimate. On wall power that doesn't matter, but the device needs an outlet near the fridge and stops during a power cut.
- A long outage loses everything except the last 8 readings. A durable buffer would need NVS or flash storage and back-filling.
