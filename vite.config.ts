import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';
import sirv from 'sirv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Serves the generated map archive (map-data/) at /data/ with HTTP Range support, for
 * both `vite` and `vite preview`. This is the *install source*: the app downloads the
 * archive from here once into on-device storage and never reads map tiles from it.
 * In production, host map-data/uk.pmtiles + uk.manifest.json + uk.places.json at /data/.
 */
function serveMapData(): Plugin {
  const dir = resolve(import.meta.dirname, 'map-data');
  const handler = () =>
    sirv(dir, {
      dev: true, // no in-memory file cache; re-stat so a rebuilt archive is picked up
      etag: true,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Accept-Ranges', 'bytes');
      },
    });
  return {
    name: 'contour-serve-map-data',
    configureServer(server) {
      if (!existsSync(dir)) server.config.logger.warn('map-data/ not found: run `npm run map:build`');
      server.middlewares.use('/data', handler());
    },
    configurePreviewServer(server) {
      server.middlewares.use('/data', handler());
    },
  };
}

/**
 * HTTPS for testing on a phone over the LAN (service workers, OPFS and geolocation need a
 * secure context). iOS only registers service workers for *trusted* certificates, so put
 * an mkcert certificate in certs/ (see README); otherwise a self-signed one is generated.
 */
function httpsConfig(mode: string) {
  if (mode !== 'https') return { plugins: [], https: undefined };
  const cert = resolve(import.meta.dirname, 'certs/cert.pem');
  const key = resolve(import.meta.dirname, 'certs/key.pem');
  if (existsSync(cert) && existsSync(key)) return { plugins: [], https: { cert: readFileSync(cert), key: readFileSync(key) } };
  return { plugins: [basicSsl()], https: undefined };
}

/** Served under a sub-path on GitHub Pages: BASE=/Contour/ npm run build */
const base = process.env.BASE ?? '/';

export default defineConfig(({ mode }) => ({
  base,
  plugins: [
    react(),
    serveMapData(),
    ...httpsConfig(mode).plugins,
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      registerType: 'autoUpdate',
      manifest: {
        name: 'Contour – UK Offline Map',
        short_name: 'Contour',
        description: 'Offline map of the United Kingdom',
        theme_color: '#f3f1ec',
        background_color: '#1d3a2b',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${base}icons/maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // App shell + every style asset (fonts, sprites, icons). The map archive is NOT
        // precached: it is installed into the Origin Private File System by the app.
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,json,pbf,webmanifest}'],
        globIgnores: ['data/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      devOptions: { enabled: true, type: 'module' },
    }),
  ],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: { host: mode === 'https' ? true : undefined, https: httpsConfig(mode).https },
  preview: { host: mode === 'https' ? true : undefined, https: httpsConfig(mode).https },
}));
