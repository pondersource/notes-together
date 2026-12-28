import { defaultClientConditions, defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react-swc'
import { VitePWA } from 'vite-plugin-pwa'
import manifest from './resources/manifest.json'
import { fileURLToPath } from 'node:url'

// The browser tests replace rs.js, see acceptance/rs-stub/README.md.
const stub = fileURLToPath(new URL('./acceptance/rs-stub/index.mjs', import.meta.url))

// https://vitejs.dev/config/
export default defineConfig({
  build: {sourcemap: false},
  resolve: {alias: process.env.RS_STUB ? [{find: /^remotestoragejs$/, replacement: stub}] : []},
  plugins: [
    react(),
    VitePWA({
      injectRegister: 'null',
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'service-worker.js',
      mode: 'production',
      includeAssets: ['/generated-icons/NotesTogether-Icon.svg', '/generated-icons/favicon.ico',
          '/icons/NotesTogether-icon-gray.svg', '/icons/NotesTogether-Icon-96x96.png',
          '/generated-icons/apple-touch-icon-180x180.png'],
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff,woff2,json}'],
        globIgnores: ['**/node_modules/**/*', '**/google*.html'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,   // the bundle must be in the precache, or the app doesn't open offline
        // A Service Worker has no document: without this, a dependency calls document.createElement and the worker never installs.
        buildPlugins: {vite: [{name: 'worker-conditions', config: () => ({resolve: {conditions: ['worker', ...defaultClientConditions]}})}]},
        minify: false,
        sourcemap: true,
      },
      manifest: manifest,
    })
  ],
  test: {
    exclude: [...configDefaults.exclude, 'acceptance/**'],   // Playwright runs those.
    environment: 'jsdom',
    environmentOptions: {jsdom: {url: "https://testorigin.org/", resources: "usable", pretendToBeVisual: true}},
    globals: true,
    // testTimeout: 5000,
    coverage: {enabled: false},
    // clearMocks: true,
    mockReset: true,
    // restoreMocks: true,
    // allowOnly: true,
    // slowTestThreshold: 300,
  }
})
