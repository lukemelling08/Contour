import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A card that sits above the bottom navigation. Its height is published as --panel-h so
 * the map buttons and toasts move up out of its way.
 */
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty('--panel-h', `${el.offsetHeight + 10}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--panel-h');
    };
  }, []);
  return (
    <div ref={ref} className={`panel ${className}`} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}
