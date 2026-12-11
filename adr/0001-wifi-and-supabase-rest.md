# ADR 0001: Wi-Fi to Supabase's REST API instead of an MQTT broker

**Status:** Accepted

## Context
The proposal used an MQTT broker. A fridge sits within range of the home router, and the data has to end up in a database the dashboard can query. BLE or LoRa would have needed a gateway.

## Decision
The ESP32 connects over Wi-Fi and POSTs JSON rows straight to Supabase's PostgREST endpoint (`/rest/v1/fridge_readings`) over HTTPS. It signs in as a dedicated device account through Supabase Auth and refreshes the token before it expires.

## Consequences
- No broker or gateway to host or keep running, and no extra radio hardware.
- Storage, auth and Row Level Security all come from one service, on the free tier.
- Each upload is a full HTTPS request, which costs more power and latency than an MQTT publish. A kept-alive TLS connection (ADR 0005) helps with both.
- The device depends on the home Wi-Fi. Local alerts don't (ADR 0004).
