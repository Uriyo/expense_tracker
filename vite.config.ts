import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';

// `npm run phone` serves over HTTPS on the local network so the microphone
// works when the app is opened from a phone on the same Wi-Fi.
const https = process.env.DAYBOOK_HTTPS === '1';

export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    // GEMINI_KEY (from .env here, from the host's environment variables on a
    // deploy) is built into the app as the key for reading cart screenshots when
    // the person has not entered their own. It is public once deployed: anyone
    // can read it from the site's JavaScript and use its quota.
    __DEFAULT_GEMINI_KEY__: JSON.stringify((process.env.GEMINI_KEY ?? loadEnv(mode, process.cwd(), '').GEMINI_KEY ?? '').trim()),
  },
  plugins: [
    react(),
    ...(https ? [basicSsl()] : []),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Daybook',
        short_name: 'Daybook',
        description: 'Tell it what you spent. It keeps the books.',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        scope: './',
        background_color: '#0D0D0D',
        theme_color: '#0D0D0D',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Long-press the app icon for these; on Android each can also be
        // dragged onto the home screen as its own one-tap button.
        shortcuts: [
          { name: 'Speak an expense', short_name: 'Speak', url: './?do=speak', icons: [{ src: 'shortcut-speak.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Type an expense', short_name: 'Type', url: './?do=type', icons: [{ src: 'shortcut-type.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Read a cart screenshot', short_name: 'Screenshot', url: './?do=screenshot', icons: [{ src: 'shortcut-screenshot.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Dashboard', short_name: 'Dashboard', url: './?do=dashboard', icons: [{ src: 'shortcut-dashboard.png', sizes: '192x192', type: 'image/png' }] },
        ],
        // Shows Daybook in Android's Share menu (installed app only); see public/share-target.js.
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [{ name: 'files', accept: ['image/*', 'application/pdf', '.pdf', 'text/csv', '.csv'] }],
          },
        },
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Never precache the share handler itself or the PDF reader, which only statements need.
        globIgnores: ['**/share-target.js', '**/assets/pdf-*.js', '**/pdf.worker*'],
        importScripts: ['share-target.js'],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
