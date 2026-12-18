import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages project site is served from /<repo>/.
const base = '/rawCinema/'

// Mode "harness" serves and builds gpu-harness.html, the page the GPU tests drive; its build goes to dist-harness
// (never deployed) and has no service worker.
const harness = (mode: string) => mode === 'harness'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base,
  plugins: [
    react(),
    harness(mode) ? null : VitePWA({
      // "prompt": a new service worker waits instead of taking over at once. Taking over at once (autoUpdate) drops
      // the old precache while the open page still asks for its own hashed decoder worker and WebAssembly file at
      // each decode, so the first session after a deploy that changed them could not open a photo (reproduced).
      // App applies the waiting version, which reloads the page, only when no photo is open and nothing runs.
      registerType: 'prompt',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'rawCinema',
        short_name: 'rawCinema',
        description: 'Sviluppo di foto RAW con look cinematografici.',
        theme_color: '#0b0b0c',
        background_color: '#0b0b0c',
        display: 'standalone',
        lang: 'it',
        // Scope/start_url must include the base path on a project Pages site.
        scope: base,
        start_url: base,
        // Placeholder PNGs; Android and Chrome install prompts need 192 and 512.
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Precache the whole app shell so it works offline. The LibRaw WebAssembly file is large but needed offline.
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,ico,woff2}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: harness(mode)
    ? { outDir: 'dist-harness', rollupOptions: { input: fileURLToPath(new URL('./gpu-harness.html', import.meta.url)) } }
    : {},
  // libraw-wasm starts its own module worker and loads its .wasm relative to itself: Vite must not pre-bundle it.
  optimizeDeps: {
    exclude: ['libraw-wasm'],
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    // Real-file tests live next to the code but the GPU tests run under node:test, not here.
    exclude: ['**/node_modules/**', 'dist/**', 'spikes/**', 'tests/**'],
  },
}))
