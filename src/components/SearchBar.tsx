import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { DataSource } from '../map/dataSource';
import type { Place, PlaceIndex } from '../search/placeIndex';
import { CloseIcon, MountainIcon, PinIcon, SearchIcon } from './icons';

interface Props {
  data: DataSource | null;
  onSelect: (place: Place, zoom: number) => void;
  onClear: () => void;
}

type IndexState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; index: PlaceIndex; label: Record<string, string>; zoom: Record<string, number> } | { kind: 'error'; message: string };

/** Floating search over the on-device place index. The index is loaded on first focus. */
export function SearchBar({ data, onSelect, onClear }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [state, setState] = useState<IndexState>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(query);

  // A new archive version brings a new index.
  useEffect(() => setState({ kind: 'idle' }), [data?.key]);

  const ensureIndex = () => {
    if (!data || state.kind === 'loading' || state.kind === 'ready') return;
    setState({ kind: 'loading' });
    import('../search/placeIndex')
      .then(async (m) => setState({ kind: 'ready', index: await m.PlaceIndex.load(data), label: m.KIND_LABEL, zoom: m.KIND_ZOOM }))
      .catch((e: Error) => setState({ kind: 'error', message: e.message }));
  };

  const results = useMemo(() => (state.kind === 'ready' ? state.index.search(deferred) : []), [state, deferred]);
  useEffect(() => setActive(0), [results]);

  const choose = (p: Place) => {
    setQuery(p.name);
    setOpen(false);
    inputRef.current?.blur();
    onSelect(p, state.kind === 'ready' ? state.zoom[p.kind] : 13);
  };

  const clear = () => {
    setQuery('');
    onClear();
    inputRef.current?.focus();
  };

  const disabled = !data;
  const showList = open && query.trim().length > 0;

  return (
    <div className={`search ${showList ? 'search--open' : ''}`} role="search">
      <div className="search__field">
        <SearchIcon className="search__icon" width={20} height={20} />
        <input
          ref={inputRef}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={disabled ? 'Search needs the UK map' : 'Search places, summits and trails'}
          aria-label="Search places, summits and trails"
          aria-expanded={showList}
          aria-controls="search-results"
          aria-autocomplete="list"
          role="combobox"
          disabled={disabled}
          value={query}
          onFocus={() => {
            setOpen(true);
            ensureIndex();
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter' && results[active]) { e.preventDefault(); choose(results[active]); }
            else if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur(); }
          }}
        />
        {query && (
          <button type="button" className="search__clear" aria-label="Clear search" onPointerDown={(e) => e.preventDefault()} onClick={clear}>
            <CloseIcon width={18} height={18} />
          </button>
        )}
      </div>
      {showList && (
        <ul id="search-results" className="search__results" role="listbox">
          {state.kind === 'loading' && <li className="search__note">Loading place index…</li>}
          {state.kind === 'error' && <li className="search__note search__note--error">{state.message}</li>}
          {state.kind === 'ready' && results.length === 0 && <li className="search__note">No matches in the UK map</li>}
          {state.kind === 'ready' &&
            results.map((p, i) => (
              <li
                key={`${p.name}-${p.lng}-${p.lat}`}
                role="option"
                aria-selected={i === active}
                className={`search__item ${i === active ? 'is-active' : ''}`}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(p)}
              >
                <span className={`search__kind search__kind--${p.kind}`}>{p.kind === 'peak' ? <MountainIcon width={16} height={16} /> : <PinIcon width={16} height={16} />}</span>
                <span className="search__text">
                  <span className="search__name">{p.name}</span>
                  <span className="search__meta">
                    {state.label[p.kind]}
                    {p.ele != null && ` · ${p.ele.toLocaleString('en-GB')} m`}
                  </span>
                </span>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
