# Notes on Notes Together

What is specific to this app. The rules that all our forks share are in
[AGENTS.md](AGENTS.md).

- **Upstream:** [DougReeder/notes-together](https://github.com/DougReeder/notes-together)
- **License:** the source files say MIT, but upstream has no license file.

## Checks

Use Node.js 22 and `npm ci`.

- `npm test -- --run`
- `npx eslint . --ext js,jsx --max-warnings 0`
- `npx vite build` (`npm run build` runs the lint and `npm ci` first)

`npm run deploy` and `npm run betatest` publish to the upstream author's
servers. Do not run them.
