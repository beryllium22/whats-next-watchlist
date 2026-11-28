# Contributing

Whats Next is a local-first Windows watchlist. Please keep the current look and everyday behavior unless a change is specifically meant to alter them.

## Develop

Use **Node.js 24 LTS** and npm:

```bash
npm ci
npm start
```

`npm run dev` is a browser-only development route with a separate library from the Electron app.

```bash
npm run check
node --test scripts/dependency-policy.test.mjs
npx playwright install chromium
npm run test:e2e
npm run format:check
```

On Windows, `npm run dist:win -- --publish never` builds the portable folder ZIP under `release/`.

## Pull requests

- Keep changes focused. Do not weaken or delete tests to make a change pass.
- Do not commit `.env` files, keys, backups, or a used **Data** folder.
- Read [architecture and safety boundaries](docs/ARCHITECTURE.md) before changing storage, identity, catalog credentials, or desktop behavior.
- Catalog tokens must remain session-only unless the owner asks otherwise.

Questions about usage belong in issues. Vulnerability reports belong in the [security policy](SECURITY.md).
