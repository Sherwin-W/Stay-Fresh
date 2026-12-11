# ADR 0006: Read-only dashboard that polls with the publishable key

**Status:** Accepted

## Context
The dashboard has to be easy to open for a demo or grader, without accounts, and must never be able to change data.

## Decision
- React + TypeScript + Vite, run locally with `npm run dev` (http://127.0.0.1:5173). Not hosted anywhere.
- Uses only the publishable (anon) key. Migration `002_public_read.sql` allows anonymous `SELECT` on rows for `fridge-05` only. Inserts still need the device account.
- Polls every 1.5 s, never overlapping requests and pausing while the tab is hidden, instead of using Supabase Realtime.
- No remote commands such as silencing the buzzer. That would need an authenticated command channel.
- A `?demo=1` mode uses synthetic data and never queries Supabase.

## Consequences
- Anyone with the publishable key (shipped in the dashboard's JavaScript) can read this device's readings. That is fine for a class demo, but it leaks when someone is home (see the STRIDE row for information disclosure). For production, require sign-in and an owner policy (`supabase/proposals/device_sharing.sql`).
- Polling is simple and robust but creates steady load. History is limited to the newest 6,000 rows without a server-side downsampling view.
