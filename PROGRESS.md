# Tomato Live progress

## Phase 1 • Project foundation

**Local verification passed on 2026-12-21. Phase 1 publication is approved. Phase 2 is on hold.**

All 19 tasks have local implementations or decisions recorded. The [Foundation checks runs](https://github.com/rahulpoddar798/TomatoLive/actions/workflows/checks.yml) record hosted results for each push. The official brief unlock time remains independently unverified.

The [API documentation](http://127.0.0.1:3000/docs) and [readiness probe](http://127.0.0.1:3000/health/ready) are available while the local stack is running. See [setup instructions](README.md).

Work on one task at a time. Record criteria before implementation, then log checks, failures, reruns and skips. Resolve blockers with the project owner. Check integration and regressions at the phase gate and wait for approval before Phase 2.

### Acceptance checklist

| # | Task | Pass condition |
| --- | --- | --- |
| 1 | Stack and contract | Runtime and framework versions are compatible. The contract below matches the brief. |
| 2 | Repository | Confirm unlock and public owner/name before publishing. Verify visibility and creation time, or record owner-directed deferral. |
| 3 | NestJS and Fastify | A bootable Nest app serves a request through Fastify. |
| 4 | Package manager | Pinned npm toolchain and committed lockfile support a clean install. |
| 5 | Module layout | App creation is separate from process startup. A feature module loads in the app. |
| 6 | Lint and format | ESLint and Prettier pass on tracked sources. |
| 7 | TypeScript | Strict compiler options are effective. Type-check and production build pass. |
| 8 | Configuration | Valid settings load. Missing database URL and invalid ports fail without printing secrets. |
| 9 | Docker and Compose | Compose validates, app image builds and starts with a non-root user. |
| 10 | PostgreSQL and PostGIS | Isolated PostgreSQL service answers a spatial SQL query and the app can connect. |
| 11 | Logging | Requests produce structured logs without request credentials or bodies. |
| 12 | Error handling | Expected and unexpected failures use the same envelope and hide internal details. |
| 13 | Request IDs | Each response, error and associated request log share a request ID. |
| 14 | OpenAPI | Swagger UI and its assets load at /docs and the JSON specification describes the API. |
| 15 | Health | Liveness stays healthy during database outage. Readiness checks PostGIS, returns 503 on outage and recovers. |
| 16 | Tests | Unit and HTTP integration suites run, including against a real spatial database. |
| 17 | CI | Workflow runs installation, static checks, build and tests on a clean runner. |
| 18 | Developer setup | README and .env.example cover clean local setup, checks and safe teardown. No secrets are tracked. |
| 19 | Deployment compatibility | Verify container port binding, environment injection, health probes and shutdown. Record hosting gaps. |
| Gate | Integration and regression | Repeat clean install, static checks, build, tests and container smoke checks. Report gaps and await approval. |

### Stack and contract decisions

- Use Node.js 22, npm 11, TypeScript, NestJS 12 with the Fastify 5 adapter, and Swagger. Use PostgreSQL with PostGIS, Docker Compose and GitHub Actions. Keep database access behind a module. Drizzle migrations and application tables begin in Phase 2.
- Use JSON with snake_case fields, JWT bearer authentication for protected resources, and an error object containing code, message and request_id. Return the same ID in X-Request-Id. Keep /docs, /health/live and /health/ready outside /api.
- Phase 1 exposes only documentation and health checks. The following routes are reserved for later phases. Do not wrap their success responses in a generic data field.

| Method | Route | Required contract |
| --- | --- | --- |
| POST | /api/eval/actors | Environment flag. Accept riders, restaurants, customers, near {lat, lng}, rider_capacity. Return riders [{id, token, capacity}], restaurants [{id, token}], customers [{id, token}]. |
| POST | /api/orders | Idempotency-Key header. Order JSON includes id, status and total. |
| POST | /api/orders/:id/status | Legal transitions only. Dispatch READY orders through the queue. |
| GET | /api/orders/:id | Order JSON includes id, status and total. |
| POST | /api/riders/:id/location | Rider location ping. |
| GET | /api/riders/:id/offers | Return offers [{offer_id, order_id}]. |
| POST | /api/riders/:id/offers/:offerId/accept | Validate the rider and 30-second deadline. |
| POST | /api/payments/webhook | Preserve raw bytes. X-Signature uses t and v1 over timestamp, dot and raw body. Accept id, type payment.succeeded and data {order_id, amount}. |
| GET | /api/orders/:id/track | Authenticated SSE with location, status and ETA. |
| POST | /api/support/ask | Answer using authorized tool results. |

### Verification log

Checks describe local results unless marked otherwise. A pending check has not passed.

- **1 passed.** Node 22.20.0 and npm 11.14.1 detected. npm view verified the Nest 12.7.4 engine range, the matching Fastify adapter with Fastify 5.12.10, and Swagger 12.1.3 peer ranges. A PowerShell comparison passed 16/16 checks on the contract table (10 routes, docs, both headers and three response shapes). Application tests are pending implementation.
- **2 verified with a timing caveat.** The first lookup used a hyphenated name and found no repository. The owner identified rahulpoddar798/TomatoLive. GitHub and gh repo view confirm public, empty, created 2026-12-21T10:47:38Z. The owner accessed the brief before creation. The official unlock time is unknown, so independent timing verification remains open. Local main and origin verified with git status and git remote -v. No new GitHub repository or push.
- **3 passed after correction.** npm install added 79 packages. Initial build failed with TS1479 because the project defaulted to CommonJS while Nest 12 uses ESM. HTTP check skipped on that build. Enabled ES modules. npm run build passed and a loopback request to GET /missing returned the expected Nest 404 over Fastify. Stopped the test server.
- **4 passed after correcting engine ranges.** npm ci installed 79 packages from lockfile v3 without changing the hash. npm ls --depth=0 passed. npm emitted EBADENGINE because Windows stripped carets in the npm pkg set command. Corrected the ranges in package.json. Offline engine-strict lock refresh and npm ci --dry-run passed, with manifest and lockfile engines equal. The gate will repeat the full install after adding the remaining dependencies. No commit or push.
- **5 passed.** Production build succeeded. An in-process Node assertion script initialized the app, resolved HealthModule, checked the Fastify adapter with no listening socket, injected a request (404) and closed the app.
- **6 passed after dependency retry.** ESLint 9 install failed with ETARGET for @eslint/eslintrc. ESLint 10 installed successfully with typescript-eslint 8. npm run format formatted the sources. npm run lint passed with zero warnings and npm run format:check passed.
- **7 passed.** tsc --showConfig reported strictNullChecks and noImplicitAny enabled. npm run typecheck and npm run build both completed with exit code 0.
- **8 passed.** npm run build passed. All 13 settings assertions passed (2 valid configurations, 7 invalid ports, 4 missing or invalid database URLs). A separate invalid startup run exited nonzero with DATABASE_URL in the error and no canary value. Valid database connectivity remains for task 10.
- **9 in progress.** Preflight found no Docker CLI in PATH and neither local PostgreSQL installation included PostGIS. After the owner's installation, the per-user CLI reported Docker 29.10.2 and Compose 5.8.1. docker compose config --quiet passed with a temporary DATABASE_URL. Two docker version probes could not reach the engine (missing named pipe). Image build, non-root runtime and container HTTP smoke checks are pending. No changes made to either existing PostgreSQL server.
- **9 static checks passed.** Parsed docker compose config --format json with PORT=38123 and a temporary URL. The loopback host port maps to 3000 and both environment variables are correct. All 171 resolved package entries have integrity hashes and npm registry URLs. The Dockerfile matches the selected Node and npm versions. docker desktop status could not reach Desktop. Tasks 10–19 and phase-level integration and regression checks have not run.
- **9 blocked.** Three subsequent server probes returned the same missing Docker engine pipe. Awaiting desktop startup by the owner. No container or database tests have run.
- **9 passed on resumption.** Docker was initially still offline. docker desktop start --detach started the Linux engine. docker compose build api completed, exec id -u returned 1000, and a loopback probe through host port 38123 returned the expected Nest 404. Removed the temporary container and network.
- **10 passed after port change.** Docker could not bind 55432. Windows listed it in excluded range 55357–55456. Verified 15432 was available and switched the local mapping. The isolated PostgreSQL 17 service passed its health check. PostGIS returned 3.5 and ST_DWithin returned true for points 0.001° apart at the equator within 120 m. The build and Nest database connection check passed, then app.close() closed the pool. Local .env is ignored by Git.
- **11 passed.** Built the app and parsed JSON logs from two injected POSTs. Method, status and duration were present. Canary strings sent in the query, bearer token, cookie and body were absent. Switched the deprecated Fastify logging option to LogController. The build and assertions passed again without the deprecation warning.
- **12 passed.** npm run build passed. Injected a missing route (404) and malformed JSON (400), both returned the expected envelope. A direct filter test with an unexpected exception returned the exact sanitized 500 body without the canary message.
- **13 passed.** Build and two-request log check passed. The app generated two unique IDs, ignored the inbound test ID, and returned matching response header, error.request_id and logged reqId. Success responses will be rechecked with docs and health.
- **14 passed after registry refresh.** Initial install returned ETARGET for es-toolkit. Online metadata confirmed the version and retry succeeded. Build passed, GET /docs returned 200 with request ID, all four referenced JS/CSS assets returned 200, and /docs-json contained the expected OpenAPI 3 title. Health routes will be verified in task 15.
- **15 passed.** Built the app and verified the OpenAPI health paths and 503 response. With the same Nest process, live/ready returned 200/200, 200/503 after stopping only the isolated database, then 200/200 after restarting it. The 503 envelope and request ID matched.
- **16 passed after test harness fix.** First npm test passed all 13 unit tests. Integration suite failed to load because Jest on Node 22 could not load a Fastify ESM dependency from CommonJS. Updated the harness to launch Nest in a native child process on a loopback ephemeral port. npm test then passed all 18 tests (13 unit, 5 HTTP) across 3 suites, including real PostGIS, a separate unreachable database, log redaction, docs assets and IDs. npm run lint passed. Jest emits the Node VM Modules experimental warning. npm reported transitive glob deprecation warnings.
- **17 passed locally.** Corrected Compose escaping so the DB health check references its runtime password instead of embedding its value. Recreated the isolated DB, verified the runtime reference via docker inspect and waited for healthy. actionlint 1.7.7 passed on the workflow. A clean Linux container using the pinned toolchain installed 514 packages via npm ci, then npm run check passed lint, formatting, type-checking, production build and all 18 tests with a real PostGIS service. GitHub-hosted Actions has not run because pushing requires owner approval.
- **Dependency review before setup docs.** npm audit --omit=dev reported zero issues. Full npm audit reported 18 moderate entries in the Jest development tree (glob and minimatch). Acceptance before continuing: only change test dependency resolution, verify clean full audit and rerun all tests, then repeat checks at the gate.
- **Dependency review passed.** The Jest 30.4.2 downgrade still yielded 18 moderate entries and was discarded before testing. Retained Jest 30.5.2 with scoped glob 14.0.9 and minimatch 11.0.20 overrides. Full npm audit now returns zero findings. All 18 tests passed again.
- **18 passed.** An initial combined file-writing command was blocked before execution. Applied the docs and sample via individual file patches. Lint and formatting passed. The first shell probe tripped on a Windows line ending after the initializer assertions. Reran using a direct Node check in an isolated container. The generated password and URL matched, rerun refused to overwrite the file, and its hash stayed unchanged. Compose validated the template. Git ignores .env and the local credential was absent from all 32 Git-visible files.
- **19 passed locally.** docker compose up --build -d --wait reported both services healthy. Liveness, readiness, Swagger and OpenAPI returned 200 with IDs on host port 38123. A standalone instance with PORT=8787 and injected database URL passed the same checks through port 38124. UID 1000 verified. Runtime excluded .env, source and Jest. Both stopped via SIGTERM (143) within the 15-second grace period. An optional diagnostic buildx history --limit flag was unsupported. Direct image build and health checks succeeded. External hosting, proxy behavior and hosted CI are untested.

### Phase 1 integration and regression gate

- **Clean Linux runner passed.** npm ci installed 482 packages from the final lockfile. npm audit reported zero findings. npm run check passed ESLint with zero warnings, Prettier, strict type-checking, production build and 18/18 Jest tests across three suites. The experimental VM Modules warning remains.
- **Default local stack passed.** Ran docker compose up --build -d --wait with the local settings. Verified HTTP 200 and request IDs for /health/live, /health/ready, /docs and /docs-json. Stopped only the project database and repeated the checks. Readiness returned the expected 503 and the other three routes stayed at 200. Restarted the database, confirmed four 200s and both containers healthy. The API and database are bound to loopback on 3000 and 15432.
- **Teardown.** Docker warned that its optional jobs extension was unavailable when removing the temporary test stack. No jobs were configured. Temporary containers, network, isolated volume and test image tags were removed. The default stack stayed healthy.
- **At the local checkpoint** the initial author lookup found no Git identity. Publication and hosted CI awaited owner approval. Cloud deployment is outside this phase.

### Phase 1 publication checks

1. Confirm the existing repository and local identity. GitHub reported the intended public repository was empty. Both author and committer resolved to the owner's GitHub username and noreply address via this repository's local Git configuration.
2. Verify that the commit contains only the 32 reviewed files. Exclude local credentials, dependencies and compiled output. Confirm the remote main branch matches the local commit after a normal push.
3. Check the push-triggered Foundation checks job for the same commit. Verify database startup, lint, formatting, type-checking, build, test totals and teardown in the hosted logs. Report failures or skipped steps before starting another phase.
