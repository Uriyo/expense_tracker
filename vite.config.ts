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
        background_color: '#E8EFE0',
        theme_color: '#E8EFE0',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
