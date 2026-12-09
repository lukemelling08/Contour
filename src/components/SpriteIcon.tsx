import { BASE } from '../config';
import { useEffect, useState } from 'react';

type SpriteIndex = Record<string, { x: number; y: number; width: number; height: number; pixelRatio: number }>;
let index: Promise<SpriteIndex> | null = null;
const loadIndex = () => (index ??= fetch(`${BASE}map/sprites/sprite@2x.json`).then((r) => r.json() as Promise<SpriteIndex>));

/** One icon from the map's own sprite sheet, so the key matches the map exactly. */
export function SpriteIcon({ name }: { name: string }) {
  const [sprite, setSprite] = useState<SpriteIndex | null>(null);
  useEffect(() => void loadIndex().then(setSprite, () => undefined), []);
  const s = sprite?.[name];
  if (!s) return <span className="sprite-icon" aria-hidden="true" />;
  const r = s.pixelRatio;
  return (
    <span
      className="sprite-icon"
      aria-hidden="true"
      style={{
        width: s.width / r,
        height: s.height / r,
        backgroundImage: `url(${BASE}map/sprites/sprite@2x.png)`,
        backgroundPosition: `${-s.x / r}px ${-s.y / r}px`,
        backgroundSize: `${128}px auto`,
      }}
    />
  );
}
