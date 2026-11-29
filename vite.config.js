import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'sw-notify.js'],
      manifest: {
        name: 'Bookshelf',
        short_name: 'Bookshelf',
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
});
