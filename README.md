# Tomato Live

Tomato Live is a food delivery backend. It assigns paid orders to nearby riders with spare capacity and streams rider locations and arrival estimates to customers.

[Live API](https://tomato-live-api-production.up.railway.app) · [Swagger UI](https://tomato-live-api-production.up.railway.app/docs) · [Architecture](ARCHITECTURE.md) · [API reference](docs/api.md)

## How dispatch works

```text
PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED
```

The restaurant can accept an order once payment succeeds. When the kitchen marks it ready, the NestJS API saves the status and queues a job in one PostgreSQL transaction.

A separate worker uses PostGIS to find the nearest eligible rider. Each offer reserves a capacity slot for 30 seconds. If the rider declines or the offer expires, the worker tries another rider. Database constraints prevent two riders from holding the same order or two orders from occupying the same slot.

Customers follow their own orders over [Server-Sent Events](docs/api.md#live-tracking). Each update includes the order status and, when available, the rider's latest position and ETA.

## Start locally

Use Node.js 22.20.0, npm 11.14.1 and Docker with Compose v2 or later. Run these commands from the repository root.

```sh
npm run env:init
docker compose up --build -d --wait
docker compose run --rm api npm run db:migrate
```

Skip `env:init` if you already have a `.env` file. It generates local secrets from [`.env.example`](.env.example) and refuses to overwrite an existing file. On Windows, use `npm.cmd` if PowerShell blocks `npm`.

Open [local Swagger UI](http://127.0.0.1:3000/docs). The [readiness endpoint](http://127.0.0.1:3000/health/ready) returns `{"status":"ready"}` when the database and PostGIS are available. Run `docker compose down` to stop the stack and keep the database volume.

## Hosted API

The [Railway sandbox](https://tomato-live-api-production.up.railway.app) runs in Singapore. Use synthetic data only. The [OpenAPI specification](https://tomato-live-api-production.up.railway.app/docs-json) describes request bodies, authentication and responses.

### Test logins

Send the [sample request](docs/api.md#test-accounts) to `POST /api/eval/actors` to create a customer, a restaurant and a rider. Each receives a separate one-hour token. Paste the appropriate token into **Authorize** in Swagger, or send `Authorization: Bearer <token>`. Use `GET /api/auth/me` to confirm the current identity.

The test account endpoint is disabled locally by default. Set `ENABLE_EVAL=true` only in an isolated environment and recreate the API container with `docker compose up -d api`. For password login or admin access, [provision a local account](docs/api.md#accounts-and-authentication).

## Feature status

| Feature                                                                                          | Availability                                                                          |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| [Orders](docs/api.md#orders) and [payments](docs/api.md#payments)                                | Idempotent creation, signed mock webhooks and role-based transitions                  |
| [Dispatch](docs/api.md#dispatch) and [tracking](docs/api.md#live-tracking)                       | Background assignment, rider heartbeats and live ETAs based on straight-line distance |
| [Two-order routes](docs/api.md#two-order-routes) and [surge](docs/api.md#surge-aware-assignment) | Enabled in the sandbox, off by default locally. Batching requires rider opt-in.       |
| [Support](docs/api.md#ai-support)                                                                | Order status and delay analysis with a local fallback when Gemini is unavailable      |
| [Rate limits](docs/api.md#rate-limits) and [metrics](docs/api.md#operational-metrics)            | Per-process limits and an admin-only metrics endpoint                                 |

## Development

With the local database running, install dependencies and run the test suite or simulate a delivery.

```sh
npm ci
npm run check
npm run simulate -- smoke
```

The simulator starts its own API and worker against a temporary database. It needs no Gemini key.

- [Development guide](docs/development.md) covers configuration, individual test suites and Docker deployment checks.
- [Database design](docs/database-design.md) explains the schema, transaction boundaries and job recovery.
- [Dispatch benchmarks](docs/benchmarks.md) cover workloads, latency measurements and known failures.

## AI usage log

- **Development.** OpenAI Codex helped design the system and wrote substantial portions of the application, migrations, tests and documentation. It also assisted with debugging, load testing and deployment.
- **Runtime.** Gemini selects `get_order_tracking` or `get_delay_analysis` from filtered question text. The backend checks ownership, reads the order and composes the answer. Gemini receives no order records or rider coordinates.
