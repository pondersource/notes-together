const { defineConfig } = require('@playwright/test');

// The tests use builds of their own, because the development server shows the app in React's strict mode,
// which makes the first note twice, and because it has no service worker.
const app = (port, folder, env) => ({
  command: `npx vite build --outDir acceptance/dist/${folder} --emptyOutDir && ` +
    `npx vite preview --outDir acceptance/dist/${folder} --host 127.0.0.1 --port ${port} --strictPort`,
  cwd: '..',
  env,
  url: `http://127.0.0.1:${port}`,
  timeout: 300_000,
});

module.exports = defineConfig({
  testDir: '.',
  timeout: 120_000,
  // The app waits two seconds between saves of the same note.
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  use: {
    locale: 'en-US',
    // Nothing outside this computer can be reached. Playwright itself answers for storage.test.
    launchOptions: { args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] },
  },
  projects: [
    {
      name: 'stub',
      testIgnore: 'remotestorage.spec.cjs',
      // The service worker has its own rs.js, which has no storage in the test process. The page works without
      // it: the worker only opens the app offline and accepts what other apps share.
      use: { baseURL: 'http://127.0.0.1:8340', serviceWorkers: 'block' },
    },
    { name: 'real rs.js', testMatch: 'remotestorage.spec.cjs', use: { baseURL: 'http://127.0.0.1:8341' } },
  ],
  webServer: [
    // RS_STUB replaces rs.js with rs-stub/, see vite.config.js.
    app(8340, 'stub', { RS_STUB: '1' }),
    app(8341, 'real', {}),
    { command: 'node rs-stub/storage-server.cjs 8342', url: 'http://127.0.0.1:8342' },
  ],
});
