# Local development

[Quick start](../README.md#start-locally) · [API reference](api.md) · [Benchmarks](benchmarks.md)

## Run the app on the host

If Compose is running, use `docker compose stop api worker` before running both processes on the host. Initialize the environment once.

```sh
docker compose up -d --wait db
npm ci
npm run build
npm run db:migrate
npm start
```

In a second terminal run `npm run worker`. Press Ctrl+C in each terminal to stop both processes. The app listens on all interfaces for container compatibility. Compose publishes only on loopback. Run `docker compose down` to stop and remove this project's containers and network, keeping the data volume.

## Settings

| Variable                   | Use                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                     | Host HTTP port, default 3000. The Compose API uses port 3000 internally.                                                               |
| `POSTGRES_PORT`            | Host database port, default 15432. If you change it, also update the port in the host URL.                                             |
| `POSTGRES_PASSWORD`        | Generated URL-safe local database password. Applied when the database volume is initialized.                                           |
| `DATABASE_URL`             | Required PostgreSQL URL for the host application and integration tests. Compose supplies an internal URL at `db:5432`.                 |
| `JWT_SECRET`               | Required signing key. Fresh setup generates 32 random bytes encoded as 64 hexadecimal characters.                                      |
| `ENABLE_EVAL`              | Defaults to false. Only the literal `true` enables public actor generation.                                                            |
| `PAYMENT_WEBHOOK_SECRET`   | Required provider signing secret. Fresh setup generates an independent random value.                                                   |
| `DISPATCH_RADIUS_METERS`   | Positive integer search radius around the restaurant, default 5000. Set the same value on API and worker. Recreate both after changes. |
| `ENABLE_SURGE`             | Worker only. Use `true` to allow a second search during a shortage. Defaults to `false`.                                               |
| `SURGE_MIN_WAITING`        | Worker only. Minimum waiting orders within the normal radius, positive integer, default 3.                                             |
| `SURGE_RADIUS_METERS`      | Worker only. Maximum total search radius, positive integer, default 8000. Must exceed the normal radius when enabled.                  |
| `SURGE_RETRY_CAP_SECONDS`  | Worker only. Integer from 4 to 15, default 5. Caps no-match retries during a shortage.                                                 |
| `ENABLE_BATCHING`          | API only. Set to `true` to form two-order routes. Defaults to `false`.                                                                 |
| `BATCH_MAX_DETOUR_SECONDS` | Maximum estimated extra time for either customer when forming a pair, 0–3600 seconds. Default 300.                                     |

Keep the password and URL consistent. Editing the password in the file does not rotate a database user's password in an existing volume. Shell variables take precedence over the file. Keep the generated file local. For a hosted process, inject a private database URL and the assigned port through the host environment. Use a PostGIS-enabled database.

For an older environment, keep existing values. For each missing key (`JWT_SECRET` or `PAYMENT_WEBHOOK_SECRET`), run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` separately and store the result in the ignored `.env`. Restart the host process or run `docker compose up -d --build --wait api` after configuration changes.

See [delivery estimates](api.md#delivery-estimates) for travel and handling times and [AI support](api.md#ai-support) for optional Gemini settings.

## Test suites

With the environment initialized and database running, run the same checks as CI.

```sh
npm ci
npm run check
```

Run `npm run check` for lint, formatting, type checks, migration checks, a build, unit tests and the database-backed suites below. The database tests use temporary databases and require permission to create databases and install PostGIS.

For a focused run, use `npm run build` first. The unit and integration commands include their own build.

| Command                    | Coverage                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm run test:unit`        | Configuration and HTTP errors, no database required                                                                         |
| `npm run test:integration` | Supertest against temporary HTTP servers, readiness, request IDs, log privacy, landing page and Swagger                     |
| `npm run test:db`          | Schema invariants, authentication, test accounts, authorization, order and payment races and rollback                       |
| `npm run test:dispatch`    | Competing workers, simultaneous offers and the 30-second deadline                                                           |
| `npm run test:recovery`    | Transaction failures, worker exits and concurrent consumers. See [dispatch recovery](database-design.md#dispatch-recovery). |
| `npm run test:tracking`    | Stream recovery, privacy, ETA, JWT expiry, heartbeats and cleanup                                                           |
| `npm run test:support`     | Offline provider tests and order data access                                                                                |
| `npm run test:operations`  | Rate limits, admin metrics, queue counts and stream cleanup                                                                 |
| `npm run test:batching`    | Detours, concurrent acceptance, pickup and delivery order, cancellation and both ETAs                                       |
| `npm run test:surge`       | Demand, radius boundaries, retry timing, metrics and interaction with batching                                              |

Use `npm run format:check` to check formatting or `npm run format` to apply it.

The normal suite uses no Gemini quota. With a private Gemini key and verified quota, run `node --env-file=.env tests/database/verify.js --support --live-gemini` after building. This optional test uses a temporary database and up to two synthetic Gemini requests. It fails if either tool uses fallback.

Jest runs with Node's experimental VM modules option for ES modules. The test server runs in a separate Node process to match production module loading. The Jest-only overrides in the package manifest avoid affected transitive versions of glob and minimatch. Drizzle Kit also has a scoped esbuild override for its legacy loader. Re-evaluate overrides when upgrading the tools.

## Before committing

Stage only the intended files and run `node scripts/check-secrets.js` from the repository root. It checks the full Git index for private paths, common token formats and embedded credentials. It reports filenames only. Review the staged diff as well. The scanner cannot identify every secret or inspect earlier commits.

The [GitHub workflow](../.github/workflows/checks.yml) runs this check and its tests on pushes and pull requests before installing dependencies. It creates a temporary database password per runner and starts PostGIS using Compose.

## Local deployment rehearsal

Run from the repository root with dependencies installed, a local Docker engine and Compose available. The test uses a separate project, random loopback ports, a new PostGIS volume and temporary signing keys. It does not use the development `.env` or call Gemini.

```sh
docker pull postgis/postgis:17-3.5
docker build -t tomato-rehearsal:local .
node tests/deployment/rehearsal.js tomato-rehearsal:local
```

The test checks the production image, applies migrations twice, verifies health and docs, then queues a paid order with dispatch stopped. It restarts the database, API and worker, accepts the resulting offer and verifies tracking, movement, ETA and delivery. The test removes its own containers, network and volume on exit. Local images remain available for reuse. This check runs separately from `npm run check`. See [hosted observations](benchmarks.md#hosted-observations) for public HTTPS, streaming and restart results.

### Earlier Render Free deployment

The [Render runbook](render-free.md) and [render.yaml](../render.yaml) describe the earlier Render environment. In that configuration, the API and worker share one web container and both pause during idle spin-down. For the current hosted API, use [Railway](../README.md#hosted-api).

After building the image above, run the combined startup and recovery exercise locally.

```sh
node tests/deployment/rehearsal.js tomato-rehearsal:local --render
```

This mode reads the Blueprint command, flags and readiness path, exercises port 10000, checks a failed migration connection and tests recovery after the dispatch worker exits. Docker limits approximate Free compute. Allow several minutes. The local test cannot establish hosted throughput, billing eligibility or uninterrupted dispatch.
