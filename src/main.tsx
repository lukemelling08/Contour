import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { registerServiceWorker } from './offline/serviceWorker';
import './styles.css';

registerServiceWorker();

// iOS Safari ignores user-scalable=no; block page-level pinch/double-tap zoom so only the
// map zooms. MapLibre handles its own touch gestures on the canvas.
const prevent = (e: Event) => e.preventDefault();
document.addEventListener('gesturestart', prevent, { passive: false });
document.addEventListener('gesturechange', prevent, { passive: false });
document.addEventListener('dblclick', (e) => {
  if (!(e.target as Element).closest('.maplibregl-canvas-container')) e.preventDefault();
}, { passive: false });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
