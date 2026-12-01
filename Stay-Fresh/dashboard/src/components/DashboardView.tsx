import { useMemo } from "react";
import {
  RANGES, TEMP_SAFE_MAX_C, DOOR_OPEN_LIMIT_MS, OPEN_THRESHOLD_DEG, CLOSED_TOLERANCE_DEG, ageMs, classifyFreshness, evaluateTempAlerts, describeClosureSource,
  formatAge, formatDuration, formatNumber, type Point,
} from "../lib/derive";
import type { Reading } from "../lib/types";
import type { ReadingsState } from "../hooks/useReadings";
import { useNow } from "../hooks/useNow";
import { Fridge } from "./Fridge";
import { LineChart } from "./LineChart";
import { StateTimeline } from "./StateTimeline";

interface Props {
  deviceId: string;
  state: ReadingsState;
  rangeKey: string;
  onRange: (key: string) => void;
  demo: boolean;
  onExitDemo?: () => void;
}

const DOOR_LABEL = { closed: "Closed", open: "Open", unknown: "Unknown" } as const;

export function DashboardView({ deviceId, state, rangeKey, onRange, demo, onExitDemo }: Props) {
  const now = useNow(1000);
  const range = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1];
  // The hook holds at least ALERT_WINDOW_MS; charts/tables only show the selected range.
  const allRows = state.rows;
  const rows = useMemo(() => allRows.filter((r) => r.receivedAt >= now - range.ms), [allRows, now, range.ms]);
  const tempAlerts = useMemo(() => evaluateTempAlerts(allRows, now), [allRows, now]);
  const latest: Reading | undefined = rows[rows.length - 1];
  const age = ageMs(latest, now);
  const fresh = classifyFreshness(age);
  const stale = fresh === "stale";
  const asOf = latest ? `as of last report, ${formatAge(age)}` : "";
  const domain: [number, number] = [now - range.ms, now];

  const tempPoints: Point[] = useMemo(() => rows.map((r) => ({ t: r.receivedAt, v: r.temperatureC })), [rows]);
  // Angle is only meaningful when the door state is known.
  const anglePoints: Point[] = useMemo(
    () => rows.map((r) => ({ t: r.receivedAt, v: r.doorState === "unknown" || r.angleQuality === "none" ? null : r.angleDeg })),
    [rows],
  );

  const alarmNow = !!latest?.alarmActive;
  const showAlarmLive = alarmNow && !stale;

  return (
    <div className="page">
      {demo && (
        <div className="demo-banner" role="status">
          <strong>DEMO MODE</strong> Synthetic data generated in your browser. Nothing here comes from your fridge or the database.
          <button className="link" onClick={onExitDemo}>Exit demo</button>
        </div>
      )}

      <header className="topbar">
        <div>
          <h1>Stay-Fresh</h1>
          <p className="muted">Fridge-door monitor · device <code>{deviceId}</code></p>
        </div>
        <div className="topbar-right">
          <span className={`pill ${demo ? "demo" : fresh}`} data-testid="freshness-pill">
            <i className="dot-ind" aria-hidden="true" />
            {demo ? "Demo" : fresh === "live" ? "Live" : fresh === "delayed" ? "Delayed" : fresh === "stale" ? "Stale" : "No data"}
          </span>
        </div>
      </header>

      {tempAlerts.hot && (
        <div className="alarm-banner" role="alert" data-testid="hot-alert">
          <span aria-hidden="true">🌡</span>
          <div>
            <strong>Temperature has been above {TEMP_SAFE_MAX_C} °C for {formatDuration(tempAlerts.hot.durationMs)}.</strong>
            <div className="small">Now {formatNumber(tempAlerts.hot.currentC)} °C. Food-safety limit is {TEMP_SAFE_MAX_C} °C; check the door and the food.</div>
          </div>
        </div>
      )}
      {tempAlerts.rising && (
        <div className="warn-banner" role="alert" data-testid="rising-alert">
          <span aria-hidden="true">📈</span>
          <div>
            <strong>Temperature is rising: +{formatNumber(tempAlerts.rising.riseC)} °C over the last {Math.round(tempAlerts.rising.windowMs / 60_000)} min.</strong>
            <div className="small">{formatNumber(tempAlerts.rising.fromC)} → {formatNumber(tempAlerts.rising.toC)} °C ({formatNumber(tempAlerts.rising.ratePerMin * 60, 1)} °C/hour trend). Is the door fully closed?</div>
          </div>
        </div>
      )}

      {showAlarmLive && (
        <div className="alarm-banner" role="alert">
          <span aria-hidden="true">⚠</span>
          <div>
            <strong>Alarm active: door has been open for more than {DOOR_OPEN_LIMIT_MS / 1000} s.</strong>
            <div className="small">{asOf}. Close the door; the alarm clears when closure is detected.</div>
          </div>
        </div>
      )}
      {alarmNow && stale && (
        <div className="stale-banner" role="status">
          The alarm was active in the last report ({formatAge(age)}). Its current state is unknown.
        </div>
      )}
      {stale && !alarmNow && (
        <div className="stale-banner" role="status" data-testid="stale-banner">
          No new readings for {formatAge(age).replace(" ago", "")}. Values below are the <strong>last known</strong>, not live.
          This does not say why: the device may be off, out of range of Wi-Fi, or unable to reach the database.
        </div>
      )}
      {fresh === "delayed" && (
        <div className="info-banner" role="status">Data is arriving later than usual (last report {formatAge(age)}).</div>
      )}
      {state.status === "error" && (
        <div className="error-banner" role="alert" data-testid="fetch-error">
          Couldn’t load from the database: {state.error}. Showing {rows.length ? "data fetched earlier" : "nothing yet"}; retrying every 1.5 s
          {state.lastOkAt ? ` (last success ${formatAge(now - state.lastOkAt)})` : ""}.
        </div>
      )}

      <section className="hero glass" aria-label="Current status">
        <div className="hero-fridge">
          <Fridge
            angleDeg={latest && latest.doorState !== "unknown" && latest.angleQuality !== "none" ? latest.angleDeg : null}
            state={latest ? latest.doorState : null}
            alarm={showAlarmLive}
            stale={stale}
          />
        </div>

        <div className={`cards${stale ? " is-stale" : ""}`}>
          <article className="card">
            <h2>Fridge temperature</h2>
            {latest && latest.temperatureC !== null ? (
              <p className="big" data-testid="temp-value">{formatNumber(latest.temperatureC)}<small>°C</small></p>
            ) : (
              <p className="big missing" data-testid="temp-missing">{latest ? "No reading" : "—"}</p>
            )}
            <p className="small muted">
              {latest && latest.temperatureC === null
                ? "The BMP280 did not report a value in the last snapshot."
                : "Air temperature inside the fridge, measured by the sensor in the middle of the fridge."}
              {stale && latest?.temperatureC !== null ? " Last known." : ""}
            </p>
          </article>

          <article className="card">
            <h2>Door</h2>
            {latest ? (
              <>
                <p className={`big door-${latest.doorState}`}>{DOOR_LABEL[latest.doorState]}</p>
                <p className="small muted">
                  {latest.angleQuality === "none" || latest.doorState === "unknown"
                    ? "No angle estimate available."
                    : <>Approx. angle <strong>{formatNumber(latest.angleDeg, 0)}°</strong> (gyro estimate, drifts)</>}
                </p>
                <p className="small muted">
                  {latest.legacyDoorState
                    ? "Gyro estimate. The device pauses uploads while the door state is unknown (e.g. before calibration)."
                    : `Closure: ${describeClosureSource(latest.closureSource)}`}
                </p>
              </>
            ) : <p className="big missing">—</p>}
          </article>

          <article className="card">
            <h2>Alarm</h2>
            {latest ? (
              <p className={`big ${latest.alarmActive ? "alarm-on" : ""}`}>
                {latest.alarmActive ? (stale ? "Was active" : "ACTIVE") : "Off"}
              </p>
            ) : <p className="big missing">—</p>}
            <p className="small muted">{latest ? `Reported ${formatAge(age)}` : "No data"}</p>
          </article>

          <article className="card">
            <h2>Open duration</h2>
            {latest ? (
              latest.doorState === "open" ? (
                <>
                  <p className="big">{formatDuration(latest.openDurationMs)}</p>
                  <p className="small muted">{asOf}. Uploaded every second while open; alarm after {DOOR_OPEN_LIMIT_MS / 1000} s.</p>
                </>
              ) : latest.doorState === "closed" ? (
                <><p className="big">Not open</p><p className="small muted">{asOf}</p></>
              ) : (
                <><p className="big missing">Unknown</p><p className="small muted">Door state unknown.</p></>
              )
            ) : <p className="big missing">—</p>}
          </article>

          <article className="card wide">
            <h2>Last received</h2>
            {latest ? (
              <>
                <p className="big small-big" data-testid="age">{formatAge(age)}</p>
                <p className="small muted">
                  {new Date(latest.receivedAt).toLocaleString()} <span className="fine">(server arrival time{latest.measuredAt ? `; device clock said ${new Date(latest.measuredAt).toLocaleTimeString()}` : ""})</span>
                </p>
              </>
            ) : <p className="big missing" data-testid="no-data">No readings yet</p>}
          </article>
        </div>
      </section>

      <div className="range-bar" role="group" aria-label="Time range">
        <span className="muted small">Range</span>
        {RANGES.map((r) => (
          <button key={r.key} className={`chip${r.key === rangeKey ? " on" : ""}`} aria-pressed={r.key === rangeKey} onClick={() => onRange(r.key)}>
            {r.label}
          </button>
        ))}
        {state.status === "loading" && <span className="muted small" role="status">Loading…</span>}
      </div>
      {state.truncated && (
        <p className="info-banner small">Showing the newest {rows.length.toLocaleString()} readings only; older data in this range isn’t loaded.</p>
      )}

      {state.status !== "loading" && rows.length === 0 ? (
        <section className="glass panel empty" data-testid="empty">
          <h2>No readings in this time range</h2>
          <p className="muted">Nothing has been received for device <code>{deviceId}</code> in the last {range.label}. Check that the device is powered, calibrated and uploading; try a longer range.</p>
        </section>
      ) : (
        <div className="grid">
          <section className="glass panel">
            <h2>Temperature</h2>
            <p className="muted small">Fridge air temperature (sensor in the middle of the fridge), one point per reading (every 5 s, every 1 s while the door is open or the alarm is on). Dashed line = 4 °C safety limit. Breaks mean no data, not zero.</p>
            <LineChart title="Temperature" unit="°C" points={tempPoints} domain={domain} minSpan={2} refLine={{ v: TEMP_SAFE_MAX_C, label: "limit 4 °C" }} empty="No temperature readings in this window." />
          </section>
          <section className="glass panel">
            <h2>Door angle (estimate)</h2>
            <p className="muted small">Gyro-integrated, so it drifts until the closed reference is reset (button press with the door shut). Dashed line = “open” threshold ({OPEN_THRESHOLD_DEG}°); the door counts as closed again at {CLOSED_TOLERANCE_DEG}° or less.</p>
            <LineChart title="Door angle" unit="°" digits={0} points={anglePoints} domain={domain} minSpan={20} refLine={{ v: OPEN_THRESHOLD_DEG, label: `open > ${OPEN_THRESHOLD_DEG}°` }} empty="No angle estimates in this window." />
          </section>
          <section className="glass panel span2">
            <h2>Door &amp; alarm history</h2>
            <p className="muted small">Built from uploaded snapshots (every 5 s, every 1 s while open, and immediately on every door or alarm change). Openings can still be missed if the device was offline or its upload queue overflowed, so this is not an exact event count.</p>
            <StateTimeline rows={rows} domain={domain} />
          </section>
        </div>
      )}

      {rows.length > 0 && (
        <section className="glass panel">
          <h2>Recent readings</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Received</th><th>Temp °C</th><th>Angle °</th><th>Door</th><th>Alarm</th><th>Open for</th></tr>
              </thead>
              <tbody>
                {rows.slice(-12).reverse().map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.receivedAt).toLocaleTimeString()}</td>
                    <td>{r.temperatureC === null ? <span className="missing">no reading</span> : r.temperatureC.toFixed(2)}</td>
                    <td>{r.doorState === "unknown" || r.angleQuality === "none" ? <span className="missing">n/a</span> : r.angleDeg.toFixed(1)}</td>
                    <td>{DOOR_LABEL[r.doorState]}</td>
                    <td>{r.alarmActive ? "ACTIVE" : "off"}</td>
                    <td>{r.doorState === "open" ? formatDuration(r.openDurationMs) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <footer className="muted small foot">
        Open/closed is a gyro <em>estimate</em>. Timestamps are when the server received each reading;
        the device sends queued readings together, so several can share an arrival time.
        This system does not measure humidity or water level.
      </footer>
    </div>
  );
}
