# SyncFlow Hub

[![Verify](https://github.com/zhusupekova/syncflow-integrations/actions/workflows/verify.yml/badge.svg)](https://github.com/zhusupekova/syncflow-integrations/actions/workflows/verify.yml)

[Engineering notes · Webhook replay and recovery](docs/engineering.md) · [Tests](tests/payments.test.mjs)

A storefront integration sandbox with signed webhooks, background jobs and a retry queue.

[Live demo](https://zhusupekova.github.io/SyncFlow-Hub/) · [Portfolio](https://zhusupekova.github.io/) · [Browser test](tests/preview.test.mjs)

![SyncFlow Hub desktop preview](docs/preview.jpg)

## Walkthrough

The NordicCraft demo follows a product catalog through checkout and background processing. Open the queue tab to inspect job states.

## Code guide

- [Retry scheduling, delivery attempts and manual recovery](server/queue.ts)
- [Express endpoints, signed webhook handling and catalog caching](server.ts)
- [Payment simulation and optional provider integration](server/payments.ts)
- [Boundary between static preview and server-backed actions](src/main.tsx)

## Run locally

Use Node.js 22.13 or newer and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by the development server.

Run locally without third-party keys to use the sandbox. The queue and cache run in memory by default. Failed jobs retry after two and four seconds before moving to the dead-letter queue. Use test data only. The static build displays example data and disables operations that require the server.

## Verification

The browser test starts a local preview of the production build and checks a user interaction in Chrome. Install Google Chrome before running it.

```sh
npm run lint
npm run build
npm test
```

The same steps run in [GitHub Actions](.github/workflows/verify.yml).
