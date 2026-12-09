/**
 * A full page (covering the map) listing saved routes or completed walks, with the main
 * action at the top ("New route" / "Record a walk"). Each row opens the route on the map;
 * its ⋯ button offers rename and delete.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatClock, formatDistance } from '../routes/geo';
import { routes, type SavedRoute } from '../routes/store';
import { RouteIcon } from './icons';

interface Props {
  title: string;
  action: ReactNode;
  list: SavedRoute[];
  empty: string;
  onOpen: (r: SavedRoute) => void;
}

export function RouteListPage({ title, action, list, empty, onOpen }: Props) {
  const [menu, setMenu] = useState<string | null>(null);
  return (
    <section className="page" aria-label={title}>
      <h1 className="page__title">{title}</h1>
      <div className="page__action">{action}</div>
      {list.length === 0 ? (
        <p className="page__empty">{empty}</p>
      ) : (
        <ul className="rlist">
          {list.map((r) => (
            <Row key={r.id} r={r} open={menu === r.id} onMenu={(o) => setMenu(o ? r.id : null)} onOpen={() => onOpen(r)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ r, open, onMenu, onOpen }: { r: SavedRoute; open: boolean; onMenu: (o: boolean) => void; onOpen: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(r.name);
  const [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) {
      setRenaming(false);
      setConfirm(false);
    }
  }, [open]);
  useEffect(() => {
    if (renaming) input.current?.select();
  }, [renaming]);

  const save = () => {
    const n = name.trim();
    if (n && n !== r.name) routes.rename(r.id, n);
    else setName(r.name);
    setRenaming(false);
    onMenu(false);
  };

  return (
    <li className={`rlist__row ${open ? 'is-open' : ''}`}>
      <div className="rlist__main">
        {renaming ? (
          <input
            ref={input}
            className="rlist__rename"
            value={name}
            maxLength={60}
            aria-label="Route name"
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') {
                setName(r.name);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button type="button" className="rlist__open" onClick={onOpen}>
            <span className={`rlist__icon rlist__icon--${r.kind}`} aria-hidden="true">
              {r.kind === 'recorded' ? <span className="dot" /> : <RouteIcon width={18} height={18} />}
            </span>
            <span className="rlist__text">
              <span className="rlist__name">{r.name}</span>
              <span className="rlist__meta">
                {formatDistance(r.distance)} · {r.ascent} m climb
                {r.kind === 'recorded' && r.duration != null ? ` · ${formatClock(r.duration)}` : ''}
              </span>
            </span>
          </button>
        )}
        <button type="button" className="rlist__more" aria-label={`Options for ${r.name}`} aria-expanded={open} onClick={() => onMenu(!open)}>
          ⋯
        </button>
      </div>
      {open && !renaming && (
        <div className="rlist__menu">
          <button type="button" className="btn" onClick={() => setRenaming(true)}>Rename</button>
          <button
            type="button"
            className={`btn ${confirm ? 'btn--danger' : ''}`}
            onClick={() => (confirm ? routes.remove(r.id) : setConfirm(true))}
          >
            {confirm ? 'Tap again to delete' : 'Delete'}
          </button>
        </div>
      )}
    </li>
  );
}
