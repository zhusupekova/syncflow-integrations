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

## Run the full demo

```sh
docker compose up --build
```

Open [localhost on port 4312](http://127.0.0.1:4312/). Use sample data only. Stop with `docker compose down`.

Run a signed sandbox payment and inspect [queue metrics](http://127.0.0.1:4312/api/metrics). SQLite persists accepted IDs and a workspace snapshot in one transaction. The metrics endpoint counts queued, retrying and dead-letter jobs and errors in the last 40 webhook records. Keep this single-process sandbox local.

![Workflow](docs/diagrams/workflow.png)

[Editable diagram](docs/diagrams/workflow.drawio) · [Build and coverage reports](https://github.com/zhusupekova/syncflow-integrations/actions/workflows/verify.yml)

CI checks the production build, runs tests and starts the Docker stack. The Node coverage report covers modules loaded by Node tests. Chrome behavior is checked separately. A successful main build produces a Pages release artifact.

## Run locally

Use Node.js 24.12 or newer and npm.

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
