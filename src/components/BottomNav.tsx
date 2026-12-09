import type { ReactNode } from 'react';
import { FlagIcon, MapIcon, PersonIcon, RouteIcon } from './icons';

export type Tab = 'explore' | 'routes' | 'completed' | 'you';

const ITEMS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'explore', label: 'Explore', icon: <MapIcon /> },
  { id: 'routes', label: 'Routes', icon: <RouteIcon /> },
  { id: 'completed', label: 'Completed', icon: <FlagIcon /> },
  { id: 'you', label: 'You', icon: <PersonIcon /> },
];

export function BottomNav({ active, onSelect, onUnavailable }: { active: Tab; onSelect: (t: Tab) => void; onUnavailable: (label: string) => void }) {
  return (
    <nav className="nav" aria-label="Main">
      {ITEMS.map((it) => {
        const ready = true;
        return (
          <button
            key={it.id}
            type="button"
            className={`nav__item ${it.id === active ? 'is-active' : ''} ${ready ? '' : 'is-soon'}`}
            aria-current={it.id === active ? 'page' : undefined}
            aria-disabled={!ready}
            onClick={() => (ready ? onSelect(it.id) : onUnavailable(it.label))}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
