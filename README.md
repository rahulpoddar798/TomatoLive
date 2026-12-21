# Tomato Live

Backend for food order dispatch and live delivery tracking. Phase 1 provides the NestJS/Fastify server, PostgreSQL with PostGIS, health probes, request IDs, logging, and OpenAPI. Phase 2 adds the [database design and migration workflow](docs/database-design.md). Domain endpoints are planned for later phases. [Progress and verification](PROGRESS.md)

## Start locally

Use Node.js 22.20.0, npm 11.14.1 and Docker with Linux containers and Compose v2 or later. Run commands from the repository root. On Windows, start Docker Desktop first. If PowerShell blocks the npm script shim, use `npm.cmd` in place of `npm`.

```sh
npm run env:init
docker compose up --build -d --wait
docker compose run --rm api npm run db:migrate
docker compose ps
```

The first command creates a private `.env` with a random database password using only Node built-ins. It refuses to replace an existing file. Skip this command on subsequent runs. Compose stores local data in a named volume. The sample configuration in [the environment template](.env.example) shows the expected fields.

| Resource                                            | Expected result                                |
| --------------------------------------------------- | ---------------------------------------------- |
| [Interactive docs](http://127.0.0.1:3000/docs)      | Swagger UI                                     |
| [OpenAPI document](http://127.0.0.1:3000/docs-json) | OpenAPI 3 JSON                                 |
| [Liveness](http://127.0.0.1:3000/health/live)       | HTTP 200 while the process serves requests     |
| [Readiness](http://127.0.0.1:3000/health/ready)     | HTTP 200 with PostGIS available, otherwise 503 |

Each response includes `X-Request-Id`. Errors include `error.code`, `error.message` and `error.request_id`. Match the ID against `reqId` in the JSON request log. Inspect local service logs with `docker compose logs --tail 50 api db`.

## Run the app on the host

If you already started both containers, stop the API with `docker compose stop api` to free its port. Make sure you have initialized the environment once.

```sh
docker compose up -d --wait db
npm ci
npm run build
npm run db:migrate
npm start
```

Press Ctrl+C to stop the host process. The app listens on all interfaces for container compatibility. Compose publishes only on loopback. Run `docker compose down` to stop and remove this project's containers and network, keeping the data volume.

## Settings

| Variable            | Use                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `PORT`              | Host HTTP port, default 3000. The Compose API uses port 3000 internally.                                               |
| `POSTGRES_PORT`     | Host database port, default 15432. If you change it, also update the port in the host URL.                             |
| `POSTGRES_PASSWORD` | Generated URL-safe local database password. Applied when the database volume is initialized.                           |
| `DATABASE_URL`      | Required PostgreSQL URL for the host application and integration tests. Compose supplies an internal URL at `db:5432`. |

Keep the password and URL consistent. Editing the password in the file does not rotate a database user's password in an existing volume. Shell variables take precedence over the file. Keep the generated file local. For a hosted process, inject a private database URL and the assigned port through the host environment. Use a PostGIS-enabled database.

## Verify

With the environment initialized and database running, run the same checks as CI.

```sh
npm ci
npm run check
```

- `npm run check` runs lint, formatting checks, strict type-checking, migration checks, build, Jest and database tests. Use the local Compose server. The database suite creates and removes a temporary database and requires permission to install PostGIS.
- `npm run test:unit` builds and runs configuration and exception tests without a database.
- `npm run test:integration` starts temporary Node servers on ephemeral loopback ports. Supertest checks real PostGIS readiness, failure behavior, request IDs, log privacy and Swagger. Use a dedicated local test database.
- `npm run format` writes Prettier changes. `npm run format:check` only checks formatting.

Jest runs with Node's experimental VM modules option for ES modules. The test server runs in a separate Node process to match production module loading. The Jest-only overrides in the package manifest avoid affected transitive versions of glob and minimatch. Drizzle Kit also has a scoped esbuild override for its legacy loader. Re-evaluate overrides when upgrading the tools.

The [GitHub workflow](.github/workflows/checks.yml) runs on pushes and pull requests. It creates a temporary database password per runner and starts PostGIS using Compose.
