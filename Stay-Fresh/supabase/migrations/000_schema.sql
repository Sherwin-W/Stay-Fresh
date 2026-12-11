-- Stay-Fresh migration 000: base table, RLS and policies.
--
-- RECONSTRUCTED, NOT EXPORTED. The original table was created by hand in the
-- Supabase dashboard and never saved to the repo. This file was rebuilt from
-- what the code relies on:
--   * firmware (include/cloud_upload.h) inserts device_id, uptime_ms,
--     angle_deg, door_open, alarm_active, open_duration_ms, temperature_c,
--     and leaves owner_id and received_at to their defaults;
--   * the dashboard (dashboard/src/lib/types.ts) reads id as a string;
--   * supabase/proposals/device_sharing.sql says the SELECT policy is
--     owner_id = auth.uid().
-- TODO(Sherwin): check every column type, default, policy and grant against
-- the live project before anyone relies on this. Dump the real definition with
-- the queries at the bottom of this file and fix any difference here.
--
-- For a NEW project only. Run it first, then 001 (optional) and 002.
-- On the existing project it is a no-op for the table, but it would add these
-- policies next to whatever policies already exist under other names.

create table if not exists public.fridge_readings (
  id                uuid        primary key default gen_random_uuid(),
  owner_id          uuid        not null default auth.uid()
                                references auth.users (id) on delete cascade,
  received_at       timestamptz not null default now(),  -- server arrival time
  device_id         text        not null,
  uptime_ms         bigint      not null check (uptime_ms >= 0),
  temperature_c     real,                                -- NULL = no reading, never 0
  angle_deg         real        not null,
  door_open         boolean     not null,
  alarm_active      boolean     not null,
  open_duration_ms  bigint      not null check (open_duration_ms >= 0)
);

alter table public.fridge_readings enable row level security;

-- The firmware signs in as a dedicated device account (DEVICE_EMAIL in
-- include/secrets.h) and may only insert rows it owns.
drop policy if exists "device inserts own readings" on public.fridge_readings;
create policy "device inserts own readings" on public.fridge_readings
  for insert to authenticated
  with check (owner_id = auth.uid());

-- Signed-in owners read their own rows. (Migration 002 adds a separate
-- read-only policy so the dashboard can read one device without signing in.)
drop policy if exists "owners read own readings" on public.fridge_readings;
create policy "owners read own readings" on public.fridge_readings
  for select to authenticated
  using (owner_id = auth.uid());

-- No UPDATE or DELETE from clients. anon gets nothing here; 002 grants SELECT.
revoke all on public.fridge_readings from anon;
grant select, insert on public.fridge_readings to authenticated;

-- Dashboard queries filter by device and sort by time (001 creates the same index).
create index if not exists fridge_readings_device_received_idx
  on public.fridge_readings (device_id, received_at desc);

-- Compare with the live project (run in the SQL editor there):
--   select column_name, data_type, is_nullable, column_default
--     from information_schema.columns
--     where table_schema = 'public' and table_name = 'fridge_readings'
--     order by ordinal_position;
--   select policyname, cmd, roles, qual, with_check
--     from pg_policies where tablename = 'fridge_readings';
--   select grantee, privilege_type from information_schema.role_table_grants
--     where table_name = 'fridge_readings' and grantee in ('anon', 'authenticated');
