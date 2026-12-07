import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// `vite build --mode android` builds the copy bundled into the Android app: no service worker
// there (the app files ship inside the APK, and native plugins handle reminders).
export default defineConfig(({ mode }) => ({
  base: './',
  worker: { format: 'es' }, // pdf.js's worker is an ES module
  plugins: [
    react(),
    VitePWA({
      // Android: the files ship inside the APK. A self-destroying worker replaces the one older
      // builds installed, clears its caches and unregisters, so updates are never served stale.
      selfDestroying: mode === 'android',
      injectRegister: mode === 'android' ? false : 'auto',
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'sw-notify.js'],
      manifest: {
        name: 'Ebla',
        short_name: 'Ebla',
        description: 'Read your PDFs and track your reading habits',
        theme_color: '#eef3ec',
        background_color: '#eef3ec',
        display: 'standalone',
        orientation: 'any',
        start_url: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,bcmap,pfb,ttf,wasm,icc}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        importScripts: ['sw-notify.js'],
      },
    }),
  ],
}));
