import type { PaddingOptions } from 'maplibre-gl';

/** Reads iOS safe-area insets (env() values can only be resolved through layout). */
export function safeAreaInsets(): { top: number; right: number; bottom: number; left: number } {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const r = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return r;
}

/** Map padding that keeps fitted content clear of the floating search bar and bottom nav. */
export function mapPadding(): PaddingOptions {
  const s = safeAreaInsets();
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  return {
    top: s.top + (small ? 72 : 84),
    bottom: s.bottom + 80,
    left: s.left + 12,
    right: s.right + (small ? 12 : 72),
  };
}
