/** A small height profile (elevation along the route) drawn as an SVG area. */
export function HeightProfile({ heights, height = 56 }: { heights: number[]; height?: number }) {
  if (heights.length < 2) return <div className="profile profile--empty" style={{ height }}>No height data here</div>;
  const lo = Math.min(...heights);
  const hi = Math.max(...heights);
  const span = Math.max(hi - lo, 30); // flat routes don't get exaggerated into cliffs
  const W = 300;
  const H = 100;
  const pts = heights.map((h, i) => `${((i / (heights.length - 1)) * W).toFixed(1)},${(H - 6 - ((h - lo) / span) * (H - 16)).toFixed(1)}`);
  return (
    <div className="profile" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,${H} ${pts.join(' ')} ${W},${H}`} className="profile__area" />
        <polyline points={pts.join(' ')} className="profile__line" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="profile__hi">{Math.round(hi)} m</span>
      <span className="profile__lo">{Math.round(lo)} m</span>
    </div>
  );
}
