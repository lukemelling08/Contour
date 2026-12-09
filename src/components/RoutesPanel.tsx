/**
 * Panels shown over the map for routes: planning (or editing) a route, looking at a saved
 * route or a completed walk, and recording a walk.
 */
import { useEffect, useState } from 'react';
import { formatClock, formatDistance, formatMinutes, walkMinutes } from '../routes/geo';
import { routes, type SavedRoute } from '../routes/store';
import type { Planner } from '../routes/usePlanner';
import { recordingStats, type Recording } from '../routes/useRecorder';
import { HeightProfile } from './HeightProfile';
import { Panel } from './Panel';

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat__value">{value}</span>
      <span className="stat__label">{label}</span>
    </div>
  );
}

// ------------------------------------------------------------------ planning
export function PlanPanel({
  planner: pl,
  name,
  onName,
  onBack,
  onSave,
  onUseLocation,
  canUseLocation,
}: {
  planner: Planner;
  name: string;
  onName: (n: string) => void;
  onBack: () => void;
  onSave: () => void;
  onUseLocation: () => void;
  canUseLocation: boolean;
}) {
  const n = pl.waypoints.length;
  return (
    <Panel>
      <div className="panel__head">
        <button type="button" className="link" onClick={onBack}>‹ Routes</button>
        {n >= 2 && (
          <span className="panel__tools">
            <button type="button" className="link" disabled={!pl.canUndo} onClick={pl.undo}>Undo</button>
            <button type="button" className="link" onClick={pl.clear}>Clear</button>
          </span>
        )}
      </div>
      {n === 0 && (
        <>
          <p className="panel__hint">Tap the map where you want to <strong>start</strong>.</p>
          <div className="panel__actions">
            {pl.canUndo && <button type="button" className="btn" onClick={pl.undo}>Undo</button>}
            {canUseLocation && <button type="button" className="btn" onClick={onUseLocation}>Start from my location</button>}
          </div>
        </>
      )}
      {n === 1 && (
        <>
          <p className="panel__hint">Now tap where you want to <strong>finish</strong>. The route is found for you.</p>
          <div className="panel__actions">
            <button type="button" className="btn" onClick={pl.undo}>Undo</button>
          </div>
        </>
      )}
      {n >= 2 && (
        <>
          <input className="panel__name" value={name} maxLength={60} aria-label="Route name" onChange={(e) => onName(e.target.value)} />
          {pl.busy ? (
            <p className="panel__hint">Finding the best way…</p>
          ) : (
            <>
              <div className="stats">
                <Stat label="Distance" value={formatDistance(pl.distance)} />
                <Stat label="Climb" value={pl.heights.length ? `${pl.ascent} m` : '–'} />
                <Stat label="Time" value={formatMinutes(pl.minutes)} />
              </div>
              <HeightProfile heights={pl.heights} />
            </>
          )}
          <p className="panel__note">
            {pl.anyStraight ? 'Dashed: no path joins those points, so that part is a straight line. ' : ''}
            Drag the line to change the way; tap a stop to remove it.
          </p>
          <div className="panel__actions">
            <button type="button" className="btn btn--primary" disabled={!pl.ready} onClick={onSave}>Save route</button>
          </div>
        </>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ a saved route or walk
export function RouteViewPanel({
  route: r,
  back,
  onBack,
  onEdit,
  onWalk,
}: {
  route: SavedRoute;
  back: string;
  onBack: () => void;
  onEdit?: () => void;
  onWalk?: () => void;
}) {
  const [name, setName] = useState(r.name);
  useEffect(() => setName(r.name), [r.name]);
  const commit = () => {
    const n = name.trim();
    if (n && n !== r.name) routes.rename(r.id, n);
    else setName(r.name);
  };
  return (
    <Panel>
      <div className="panel__head">
        <button type="button" className="link" onClick={onBack}>‹ {back}</button>
      </div>
      <input
        className="panel__name"
        value={name}
        aria-label="Name"
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <div className="stats">
        <Stat label="Distance" value={formatDistance(r.distance)} />
        <Stat label="Climb" value={`${r.ascent} m`} />
        {r.kind === 'recorded' && r.duration != null ? (
          <Stat label="Moving time" value={formatClock(r.duration)} />
        ) : (
          <Stat label="Time" value={formatMinutes(walkMinutes(r.distance, r.ascent))} />
        )}
      </div>
      <HeightProfile heights={r.profile ?? []} />
      {(onEdit || onWalk) && (
        <div className="panel__actions">
          {onEdit && <button type="button" className="btn" onClick={onEdit}>Edit</button>}
          {onWalk && (
            <button type="button" className="btn btn--primary" onClick={onWalk}>
              <span className="dot dot--light" aria-hidden="true" /> Walk it
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ recording
export function RecordPanel({
  rec,
  following,
  onBack,
  onStart,
  onPause,
  onResume,
  onFinish,
  locating,
}: {
  rec: Recording | null;
  following: SavedRoute | null;
  onBack: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onFinish: () => void;
  locating: boolean;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (rec?.status !== 'recording') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [rec?.status]);

  if (!rec)
    return (
      <Panel>
        <div className="panel__head">
          <button type="button" className="link" onClick={onBack}>‹ Completed</button>
        </div>
        <p className="panel__hint">Keep the app open while you walk: the screen stays on while recording.</p>
        <div className="panel__actions">
          <button type="button" className="btn btn--record" onClick={onStart}>
            <span className="dot" aria-hidden="true" /> Start recording
          </button>
        </div>
        {locating && <p className="panel__note">Waiting for your location…</p>}
      </Panel>
    );

  const { distance, elapsed } = recordingStats(rec, now);
  return (
    <Panel>
      <div className="panel__head">
        <p className={`rec-state ${rec.status === 'recording' ? 'is-live' : ''}`}>
          <span className="dot" aria-hidden="true" /> {rec.status === 'recording' ? 'Recording' : 'Paused'}
          {following && <span className="rec-state__route"> · {following.name}</span>}
        </p>
        <button type="button" className="link" onClick={onBack}>Hide</button>
      </div>
      <div className="stats">
        <Stat label="Time" value={formatClock(elapsed)} />
        <Stat label="Distance" value={formatDistance(distance)} />
        <Stat label={following ? 'Route' : 'Pace'} value={following ? formatDistance(following.distance) : distance > 100 ? `${(distance / 1000 / (elapsed / 3_600_000)).toFixed(1)} km/h` : '–'} />
      </div>
      <div className="panel__actions">
        {rec.status === 'recording' ? (
          <button type="button" className="btn" onClick={onPause}>Pause</button>
        ) : (
          <button type="button" className="btn" onClick={onResume}>Resume</button>
        )}
        <button type="button" className="btn btn--primary" onClick={onFinish}>Finish &amp; save</button>
      </div>
    </Panel>
  );
}
