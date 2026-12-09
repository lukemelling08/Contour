import { registerSW } from 'virtual:pwa-register';

let registered = false;
let busy = false;
let reloadPending = false;

/**
 * Marks a download/verification as running. A new app version that takes over meanwhile
 * is applied (by reloading) only once it has finished, so no download is interrupted.
 */
export function setUpdateBlocked(isBusy: boolean): void {
  busy = isBusy;
  if (!busy && reloadPending) window.location.reload();
}

/** Registers the service worker (app shell cache + local archive server). */
export function registerServiceWorker(): void {
  if (registered || !('serviceWorker' in navigator)) return;
  registered = true;
  // A new version activates itself (skipWaiting + clients.claim). Reload into it so the page
  // code always matches the service worker and the data format it expects.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // first install: nothing old to replace
    if (busy) reloadPending = true;
    else window.location.reload();
  });
  registerSW({
    immediate: true,
    onRegisterError(err: unknown) {
      console.error('Service worker registration failed', err);
    },
  });
}

/** Tells the service worker to drop its cached file handle after the archive changes. */
export function notifyArchiveChanged(): void {
  navigator.serviceWorker?.controller?.postMessage({ type: 'archive-changed' });
}

export const swControlsPage = (): boolean => !!navigator.serviceWorker?.controller;
