# Notes on Notes Together

What is specific to this app. The rules that all our forks share are in
[AGENTS.md](AGENTS.md).

- **Upstream:** [DougReeder/notes-together](https://github.com/DougReeder/notes-together)
- **Live site:** <https://notes-together.pondersource.com>, published on every push
  to `main` (`.github/workflows/pages.yml`). The Pages source of the repository
  has to be "GitHub Actions".
- **License:** the source files say MIT, but upstream has no license file.

## Storage

- `src/RemoteNotes.js` is the remoteStorage.js data module: a note is JSON at
  `documents/notes/<uuid>`, a tag is at `documents/notes/savedSearches/<words>`.
  Litewrite and Hyperdraft use the same format, so don't change it.
- `src/storage.js` connects it to the app's own index of the notes, the
  IndexedDB database `noteDb`. The app reads from `noteDb`; rs.js has its own
  database, `remotestorage`, with what still has to be sent. Disconnecting
  empties the second one only.
- `src/service-worker.js` also loads `src/storage.js`, for notes that other apps
  share with this one. There, rs.js has no `localStorage` and is never connected:
  it only puts the note in the `remotestorage` database, and the page sends it.
  So nothing that the worker imports may use `window` or `document` while loading.
  `main.jsx` doesn't register the worker on `localhost`; use `127.0.0.1` to test it.
- `vendor/` has our builds of rs.js (`remotestoragejs`) and its widget, with all
  storages. The other Ponder Source apps use the same files.

## Checks

Use Node.js 22 and `npm ci`.

- `npm test -- --run`
- `npx eslint . --ext js,jsx --max-warnings 0`
- `npx vite build` (`npm run build` runs the lint and `npm ci` first)
- `npm --prefix acceptance test` for the browser tests, after
  `npm ci --prefix acceptance` and
  `npx --prefix acceptance playwright install chromium`. They build the app
  themselves. Most of them replace rs.js with
  [acceptance/rs-stub](acceptance/rs-stub/README.md) and block the service
  worker, which has an rs.js of its own; `remotestorage.spec.cjs` uses the real
  rs.js and the service worker with a local storage server.

`npm run deploy` and `npm run betatest` publish to the upstream author's
servers. Do not run them.
