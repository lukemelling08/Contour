import { useEffect, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { CompassIcon } from './icons';

/** A compass that appears only when the map is rotated. */
export function MapControls({ map }: { map: MlMap | null }) {
  const [bearing, setBearing] = useState(0);

  useEffect(() => {
    if (!map) return;
    const update = () => {
      setBearing(map.getBearing());
    };
    update();
    map.on('rotate', update);
    return () => {
      map.off('rotate', update);
    };
  }, [map]);

  const rotated = Math.abs(bearing) > 0.5;

  return (
    <div className="controls">
      <button
        type="button"
        className={`fab fab--small compass ${rotated ? 'is-visible' : ''}`}
        aria-label="Reset map to north"
        tabIndex={rotated ? 0 : -1}
        aria-hidden={!rotated}
        onClick={() => map?.resetNorth({ duration: 300 })}
      >
        <CompassIcon style={{ transform: `rotate(${-bearing}deg)` }} />
      </button>
    </div>
  );
}
