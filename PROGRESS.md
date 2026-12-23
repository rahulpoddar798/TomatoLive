# Tomato Live progress

**Phase 15 deployment preparation passed locally.** See the [Render Free runbook](docs/render-free.md) and [verification log](#phase-15--deployment). Hosted rollout and live checks remain pending.

## Phase 1 • Project foundation

**Phase 1 published.** [Hosted checks](https://github.com/rahulpoddar798/TomatoLive/actions/runs/50793679537) passed on 2c29e3b. All 18 tests passed with no skipped steps. Phase 2 was approved.

All 19 tasks have local implementations or decisions recorded. The [Foundation checks runs](https://github.com/rahulpoddar798/TomatoLive/actions/workflows/checks.yml) record hosted results for each push. The official brief unlock time remains independently unverified.

The [API documentation](http://127.0.0.1:3000/docs) and [readiness probe](http://127.0.0.1:3000/health/ready) are available while the local stack is running. See [setup instructions](README.md).

Work on one task at a time. Record criteria before implementation, then log checks, failures, reruns and skips. Resolve blockers with the project owner. Check integration and regressions at the phase gate and await approval before each new phase.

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

## Phase 2 • Database architecture

### Acceptance checklist

Use an isolated PostGIS instance. Each incremental schema probe must compile and run against PostgreSQL before the next task. Keep earlier checks as regression tests at the gate.

| # | Task | Pass condition |
| --- | --- | --- |
| 1 | Drizzle ORM | The Nest provider uses the existing pool and executes a typed query. |
| 2 | Migrations | Versioned generation and application work. Rerunning the migrator leaves the ledger unchanged. |
| 3 | Enums | PostgreSQL accepts the planned roles and statuses and rejects unknown values. |
| 4 | Core entities | Users, restaurants, riders, orders and items persist, with valid amounts, locations and quantities. |
| 5 | Rider slots | Positive slots uniquely define rider capacity. Duplicates fail. |
| 6 | Locations | One valid WGS84 point and heartbeat per rider. Updates replace the latest point. |
| 7 | History and payments | Order events preserve chronology. Payment IDs are unique and amounts checked. |
| 8 | Idempotency | One record per customer and key, with fingerprint and replay data. |
| 9 | Dispatch | Offers reference provisioned slots. Due jobs can be claimed and stale timeouts identified. |
| 10 | Foreign keys | Reject orphaned and mismatched references and verify relationships in the catalog. |
| 11 | Partial uniqueness | Active orders and slots cannot be allocated twice. Terminal offers free capacity. |
| 12 | Spatial indexes | Verify radius, ordering, offline filtering and index use with representative data. |
| 13 | Transactions | Document locking, retries and rollback. Verify two sessions cannot claim the same locked job. |
| 14 | ER diagram | Document every table and relationship, migrations, operations and assumptions. |
| Gate | Integration | Migrate a blank DB, repeat without drift, verify integrity and regressions, report failures and omissions. |

### Verification log

- **1 passed.** Installed drizzle-orm 0.45.4. npm run build succeeded. A Nest provider probe reached the separate PostGIS instance on port 15433, ran PostGIS_Version() and returned the expected integer 42 via Drizzle. App shutdown closed the existing pool.
- **2 passed.** Drizzle Kit generated 0000_postgis. Built and ran the session-locked migrator twice on a database created from template0. Both runs returned ledger count 1 and PostGIS 3.5. drizzle-kit check passed. npm warned about deprecated esbuild-kit dependencies.
- **3 passed.** Compiled all six enums, generated disposable SQL and ran it inside a rolled-back PostgreSQL transaction. Six valid casts succeeded and an unknown status failed with 22P02 as expected. Subsequent schema probes repeat prior assertions.
- **4 passed after correction.** Five core tables accepted the fixtures and rejected negative totals, zero quantity, unpaid acceptance and invalid latitude. Generated geometry(point) lacked SRID enforcement. Added a WGS84 constructor, explicit checks and a 3857 rejection test. Recompiled and repeated the probes successfully. npm audit showed 4 moderate entries in Drizzle Kit's legacy esbuild chain. npm install and update retained the old version. Reinstalling Kit after a scoped override resolved it. npm ls esbuild and npm audit passed with zero findings. Upstream loader deprecation warnings remain.
- **5 passed.** Provisioned two slots for one rider and one for a second. Duplicate rider/slot failed with 23505 and zero slot with 23514. Prior assertions passed.
- **6 passed.** Two pings upserted into one row with the newest longitude and server timestamp. Out-of-range longitude failed valid_position. Compilation and cumulative SQL tests passed.
- **7 passed.** Timeline ordering by timestamp and identity was verified. Update/delete attempts raised 55000, duplicate provider event raised 23505 and incorrect payment amount raised 23503. An evidence record was accepted. All earlier checks passed again.
- **8 passed.** Two customers reused the same key. Duplicate within one customer failed customer_key and mismatched order ownership failed idempotency_owner. Prior checks passed.
- **9 passed.** A provisioned slot accepted a pending offer with exactly 30 seconds between timestamps. Claimed a due dispatch job. Invalid acceptance at the deadline, missing expiry offer and expiry for another order all failed as intended.
- **10 passed.** Catalog query found all 16 validated foreign keys. Wrong role, nonexistent restaurant, unknown slot, deleting a referenced slot and orphaned location all raised foreign key violations.
- **11 passed.** One accepted and one pending offer occupied the two slots. A second active order allocation and a second active slot allocation each failed with their named unique constraints for both pending and accepted states. Completion and rejection allowed reuse. A different payment event ID for a second success also failed.
- **12 passed.** Generated 3,002 locations. A 120 m radius returned the expected two in distance order. A rider at exactly 60 seconds was excluded. EXPLAIN used rider_position_gist with the normal planner. Generated foundation and append-only history migrations, applied them after the extension to phase2_blank and reran all SQL probes. Three ledger entries verified.
- **13 passed.** Documented lock order, deadlines, transaction boundaries and retries. npm build output ran the database verifier against a fresh temporary database. Two migration passes produced identical ledgers. Drizzle point round-trip succeeded. A locked job was invisible to a second claim and became available after rollback. pg_blocking_pids confirmed real overlap in two additional sessions competing for order and slot. Each losing insert failed 23505 on the intended index. The temporary database was removed.
- **14 passed.** Compared all diagram edges to the generated SQL. All 13 application tables and 16 foreign keys matched, including the optional actor and expiry relationships. README now includes host and container migration commands. The gate will exercise those commands.

### Phase 2 integration and regression gate

- **First run failed** at lint with four no-undef errors for console in the database verifier. Imported node:console explicitly. Subsequent steps did not run.
- **Second run** passed lint, formatting, type-checking, migration journal check, build and 13 unit tests. The shared HTTP fixture exceeded its 12 s startup timeout during the Docker build and all 5 integration tests failed. Remaining checks did not run. A separate process took 9.9 s to listen. Allowed 45 s for child startup with an additional 15 s only on the two tests/hooks that start processes. No production or normal HTTP deadline changed. The Docker build itself passed.
- **Final Windows run passed.** npm run check completed all static checks, build, 18/18 Jest tests, fresh database migration and rerun, SQL integrity and spatial plan assertions, Drizzle coordinate round trip, job rollback and two competing allocation tests. npm run db:generate reported no schema changes. npm audit returned zero findings.
- **Linux run passed.** The Docker build performed npm ci and compiled the app. A separate build-stage container ran npm run check against the isolated PostGIS service. All 18 Jest tests and database probes passed. The Node VM Modules warning remains.
- **Migration and smoke checks passed.** Two host executions and a container migration left exactly three ledger rows on the isolated server. Both health endpoints, Swagger and OpenAPI returned 200. After confirming the project development database contained only the PostGIS catalog in public, applied all three migrations to it. Verified 13 application tables, zero fixture users and all four HTTP probes. Removed the temporary Compose containers, volume, network and temporary image tags. Both local development services remain healthy.
- **Not run.** Phase 2 hosted Actions awaits a push. No hosted database changes, endpoint-level dispatch race tests or city-scale benchmarks were performed. These are outside the local schema gate.

### Phase 2 publication

The owner approved the 22 reviewed files. Before committing, require a matching manifest, no credentials or generated output in the index, and a passing local check. After the push, verify the remote commit and the corresponding hosted workflow including database assertions and teardown. Report the results before requesting Phase 3 approval.

- The manifest matched all 22 changed paths. The credential scan passed. The first publication run of `npm.cmd run check` stopped at formatting because Prettier included two private handoff documents. Later steps did not run on that attempt. Excluded the local handoff directory from Prettier.
- The full rerun passed lint, formatting, type checks, migration metadata, build, 18/18 Jest tests and all database probes, including both concurrent conflicts. Hosted results are recorded in the linked workflow history for the pushed commit.

## Phase 3 • Authentication and evaluation actors

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | JWTs and role claims | Signed tokens for all four schema roles verify. Reject invalid signature, issuer, audience, expiry, role and subject. No embedded signing key. |
| 2 | Authorization guards | Protected by default. Anonymous access to public health and docs works. Missing or invalid token returns 401, disallowed role 403. |
| 3 | Ownership | Reject a different rider's ID. Allow self and explicitly authorized admins only. |
| 4 | Validation and errors | Reject unknown properties, malformed data and invalid nested fields with consistent request IDs and no secrets. |
| 5 | Login | Existing users authenticate. Incorrect and missing credentials never issue tokens. Verify account creation method agreed with owner. |
| 6 | Evaluation hook | Flag defaults off. Only when enabled, POST /api/eval/actors returns the exact envelope, including zero counts. No admin fixtures. |
| 7 | Positions | Generated restaurant and rider points are within the documented distance of near, including at coordinate boundaries. |
| 8 | Capacity | Each generated rider has exactly the requested positive slot numbers. |
| 9 | Heartbeats | Persist one current database timestamp per rider. |
| 10 | Actor tokens | Returned tokens authenticate against persisted actors with correct roles. Verify rollback and repeat runs. |
| 11 | OpenAPI | Swagger declares bearer auth, protected operations, public exceptions and evaluation request and response fields. |
| Gate | Regression and integration | Run full checks with real PostGIS, isolated HTTP tests, container checks and audit. Record gaps. Await owner approval. |

### Verification log

- Owner approved email/password login, private account CLI, no public signup, GET /api/auth/me and a rider ID/capacity lookup for self or admins.
- **1 passed.** Installed jose 6. Incremental tsc and node --test tests/auth/tokens.test.js passed 3/3 including four roles, invalid signing key, expiry, issuer, audience and claims. Renamed the suite to tokens.check.js for separate Node execution outside Jest.
- **2 passed.** Incremental tsc and Fastify injection verified public health/docs, three unauthorized requests, valid identity and role denial via guard probe. Generated a dedicated random signing secret in the ignored local environment and updated fresh setup and CI.
- **3 passed.** tsc and Fastify probes returned 403 for unrelated riders and other roles, and 404 for authorized missing IDs. Created a dedicated test DB from template0 and migrated it. Self and admin lookups returned exactly the fixture ID and capacity 2.
- **4 passed.** Incremental tsc, ValidationPipe checks for valid boundaries, nested fields, unknown keys, counts, capacity and email, and an injected invalid UUID with matching 400 request ID passed.
- **5 passed.** Compiled the provisioning CLI and login endpoint. Ran four CLI processes with private stdin passwords against the temporary PostGIS database. All four roles authenticated and their JWTs returned the expected identities. Incorrect credentials and missing account returned 401. Missing password and role injection returned 400.
- **6 passed.** Fastify tests confirmed 404 while disabled and the exact enabled response keys for empty and nonempty requests. Five invalid inputs returned 400 with matching IDs. The temporary DB is isolated from the development stack.
- **7 passed.** Incremental tsc and PostGIS distance probes checked all generated points in three batches including longitude 180 and latitude -90. All five points per batch were within 500 m.
- **8 passed.** Incremental tsc plus three rider-only HTTP batches at capacities 1, 2 and 20. SQL verified each rider had exactly slot numbers 1 through capacity.
- **9 passed.** The location insert uses the schema's clock_timestamp default. A fresh three-rider batch yielded three distinct latest rows, each within the last 60 seconds and no timestamp in the future.
- **10 passed.** Verified 9 JWT identities against SQL and /api/auth/me. Repeat batch generated distinct IDs. A temporary rejecting constraint in the isolated test DB caused an expected 500 and no additional users. Removed the fault injection constraint.
- **11 passed.** Compiled and checked Swagger HTML and /docs-json. Both protected paths declare bearer auth. Login and enabled fixture generation are public. Request and response schemas contained the expected fields.
- Gate attempt 1 ran npm.cmd run check. ESLint passed. Prettier flagged src/auth/provision.ts and src/eval/eval.controller.ts. Later checks did not run due to the formatting failure. Reapplied Prettier --write to both files and verified --check passed.

### Phase 3 integration and regression gate

- **Passed locally.** Retry of npm.cmd run check exited 0. ESLint, Prettier, typecheck, Drizzle metadata and build passed. Jest passed 18/18 across three suites with the experimental VM modules warning. Node token tests passed 3/3. No tests skipped. PostGIS verification passed for clean and repeat migrations, integrity, spatial plan, transaction recovery, active order and slot conflicts, CLI login, access checks, Swagger, flag behavior and atomic actor creation. The injected slot failure produced the expected 500 and rolled back. Removed the separate phase probe database.
- README documents credentials, private provisioning, auth, fixture limits and the evaluator flag. Prettier --check README.md passed after formatting. An isolated Node probe of scripts/init-env.js verified random key format, separate password, matching URL, default flag and refusal to overwrite. npm.cmd audit found zero known vulnerabilities. Docker actionlint 1.7.7 passed on .github/workflows/checks.yml.
- docker compose --progress quiet up -d --build --wait --wait-timeout 150 api passed. docker compose ps showed two healthy services. docker compose exec -T api id -u returned 1000. Node fetch received 200 on both probes and both docs URLs, 401 for anonymous /api/auth/me and 404 posting to /api/eval/actors. OpenAPI included auth and rider paths and omitted the disabled hook.
- git diff --check passed with a working-copy newline warning. The 13 modified and 12 new files cover auth, eval, HTTP setup, tests, dependencies, local and CI configuration and documentation. A literal scan found neither local credential in these files. Local environment and handoff remain ignored.
- **Gaps.** Password input tested via stdin only. Interactive terminal masking was not manually observed. Enabled evaluator tested in isolation with PostGIS. No hosted Phase 3 run or deployment. One-hour stateless JWTs, 500 m fixture radius, 0–5,000 per role and capacity 1–20 are implementation defaults. Maximum batch load was not benchmarked. Phase 4 requires separate approval.

### Phase 3 publication

The owner approved the 25 reviewed files. Verify the staged manifest, whitespace and credential exclusions before committing. Confirm the remote main SHA matches the new commit and check the push workflow, including database teardown. Phase 4 remains on hold.

The 25 staged paths matched. git diff --cached --check and the credential scan passed. git push origin main succeeded and git ls-remote confirmed d72aa21. gh run watch 50819892776 --exit-status and gh run view --log confirmed 12 successful steps, no failures or skips, 18/18 Jest and 3/3 JWT tests, migrations, spatial and concurrency checks, authentication and fixture integration, rollback and database teardown. The check job took 51 seconds. Two deprecated esbuild-kit packages and experimental Node VM modules produced warnings. The local suite was already verified and was not repeated during publication.

## Phase 4 • Orders

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Contract | Record owner decisions on payload, price source, units, roles, payment, cancellation and retries. Compare against brief and schema. |
| 2 | Validation and totals | Valid input normalizes consistently. Reject invalid keys, coordinates, items, amounts, unknown fields and overflow. Check boundary cases. |
| 3 | Atomic creation and replay | Only customers create. Persist one order, items, initial event, key and response together. Prove duplicate replay, changed-input conflict, cross-customer isolation and rollback in PostGIS. |
| 4 | Read access | GET returns top-level id, status and total. Verify ownership, unrelated actors, assignment, missing IDs and invalid IDs. |
| 5 | Transition policy | Exercise the full transition matrix, payment prerequisite, role checks, cancellation and terminal states. |
| 6 | Status writes and history | Verify locked state changes, actor timeline, atomic READY job, slot release and rollback. No HTTP dispatch. |
| 7 | API and concurrency | Exercise the three routes with real tokens and PostGIS. Race identical and conflicting retries and competing status changes. Verify stored counts and history. |
| 8 | Documentation | Verify OpenAPI auth, headers, bodies, responses and README examples against the implemented contract. |
| Gate | Integration and regression | Run all checks, verify Compose and report test results, warnings and gaps. Publication and Phase 5 require separate approval. |

### Verification log

- Owner approved starting Phase 4. Task 1 awaits contract confirmation. No implementation tests run yet.
- **1 passed.** Owner approved all three decisions. Customers submit restaurant_id, delivery coordinates and items with name, quantity and unit_price. Money uses integer minor units throughout. Mock prices come from the request. Compute a positive total. A customer-scoped Idempotency-Key replays the original 201 on normalized retries and conflicts with 409 on a changed request. Customer, restaurant, assigned rider and admin can read. POST status uses {status}. Restaurant accepts after payment and marks READY. Assigned rider picks up and delivers. Customer may cancel only PLACED. Restaurant and admin may cancel before pickup. Release any reservation. Refunds excluded.
- Compared .tomato-handoff/BRIEF.md, docs/database-design.md and src/database/schema.ts. All required paths and top-level fields fit the existing tables, enums, integer range, customer_key, paid_before_acceptance and active-offer constraints. No schema changes needed. Documentation review only.
- **2 passed.** docker compose ps initially failed with the engine stopped. docker desktop start --detach and docker compose up -d --wait db restored a healthy PostGIS service. Ran input tests against a temporary tsc --noCheck build while waiting, then strict incremental tsc and node --test tests/orders/input.check.js. Both runs passed 2/2. Checked normalization, key boundaries, nested fields, coordinate bounds, nonnegative prices, positive quantities and totals, int32 max and overflow. No skipped tests.
- **3 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js passed. Verified customer-only POST, 401/403, missing key, unknown restaurant, total 550, 201 replay, 409 mismatch, independent keys by customer and SQL counts. An intentional 500 at the final key insert left no partial rows. Prior DB and auth checks passed.
- **4 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js passed. Owner, restaurant, admin and accepted rider access verified. Pending and unrelated riders, unrelated customers and restaurants rejected. Checked 401, invalid UUID 400 and missing order 404. Payment and offer fixtures were seeded directly in the isolated DB.
- **5 passed.** Strict incremental tsc and node --test tests/orders/transitions.check.js passed 1/1. All 288 role, current status, target status and payment combinations matched the approved matrix. The ownership checks on writes follow in task 6.
- **6 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js passed. Payment and assignment fixtures were seeded in the throwaway DB. Confirmed 409 before payment, role and ownership checks, full lifecycle and five-event actor timeline, original 201 body after delivery, three cancellation paths and slot closure. A forced 500 inserting a READY job rolled status and timeline back. Successful retry inserted one job. No worker or webhook ran.
- **7 passed.** node --env-file=.env tests/database/verify.js passed. Authenticated Fastify injection with PostGIS verified malformed inputs, ten simultaneous same-key retries returning one order, a competing payload returning 409, no orphan rows, customer cancellation against acceptance, five READY writes producing one event and job, and pickup against cancellation with exactly one winner. This covers order races only. Simulator and worker races belong to later phases.
- **8 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js verified all three OpenAPI paths, bearer auth, required header, request fields, status enum, responses and error codes. A node --input-type=module probe parsed the README examples through ValidationPipe and normalize and matched the documented PLACED total of 550. Updated the database design money convention.
- Gate attempt 1 ran npm.cmd run check. ESLint passed, Prettier flagged src/orders/orders.service.ts. Type, migration, build, Jest, Node and DB checks did not run in this attempt. Reformat and retry.

### Phase 4 integration and regression gate

- Reapplied Prettier --write to src/orders/orders.service.ts and verified --check. The full npm.cmd run check retry exited 0. ESLint, formatting, type checks, migration metadata and build passed. Jest passed 18/18 with the existing experimental VM modules warning. Node passed 6/6 including JWTs, order inputs and all 288 transition cases. No skipped tests. The temporary PostGIS suite passed migration, integrity, concurrency, auth, orders, rollback and Swagger checks. npm.cmd audit reported zero known vulnerabilities.
- git diff --check passed with a local line-ending warning. Credential scan checked all 14 files against the local password, signing key and webhook prefix. The environment and personal handoff remain ignored. No dependencies or migrations added.
- docker compose --progress quiet up -d --build --wait --wait-timeout 150 api passed. docker compose ps showed healthy API and PostGIS. API user ID 1000. Node fetch verified both health probes and both docs URLs returned 200, all three routes were listed, anonymous creation returned 401 and disabled actor generation returned 404.
- docker compose run --rm --no-deps -T api node --input-type=module ran a real HTTP test on loopback in a separate container against a freshly migrated temporary database. Verified total 550, unpaid acceptance 409, cancellation, GET current state and original 201 replay. Removed temporary database. Evaluator enabled only in isolated tests.
- **All eight tasks passed locally.** Six modified files cover setup, documentation and test integration. Eight new files under src/orders and tests/orders implement and verify order handling. Implementation limits include 100 items, 200 characters per name, visible ASCII keys up to 255 characters excluding commas and signed 32-bit totals. Item order is significant.
- **Gaps.** Prices are supplied by the mock client. Payment success and rider assignments were seeded for isolated lifecycle tests. No real webhook, worker or dispatch load was tested. Phase 5 requires separate approval.

### Phase 4 publication

The owner approved the 14 reviewed files. Check the staged paths, whitespace and credential exclusions before committing. Verify that remote main and the push workflow match the commit. Confirm the hosted order tests, regressions and database teardown before reporting results.

The staged manifest, git diff --cached --check and credential scan passed. git push origin main succeeded. git ls-remote confirmed 490acc34c6cec909bb9bb06d8836524a422960dc. gh run watch 50826753620 --exit-status and gh run view --log verified the matching push run. All 12 steps passed, including database cleanup. The job took 42 seconds. Jest passed 18/18 and Node passed 6/6 including 288 transition cases. PostGIS, auth, rollback, order access, replay, lifecycle, concurrency and OpenAPI checks passed. No failures or skipped steps. Two esbuild-kit deprecation warnings and the experimental VM modules warning remain. The previously verified local suite was not repeated during publication.

## Phase 5 • Payments

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Webhook contract | Compare the brief, existing order rules and schema. Confirm timestamp tolerance, replay responses and cancellation behavior with the owner. |
| 2 | Configuration and raw body | Use a dedicated environment secret. Verify local and CI setup, missing configuration behavior and exact byte preservation including whitespace and UTF-8. Keep credentials out of source and logs. |
| 3 | Signature and timestamp | Verify X-Signature against the timestamp, dot and original bytes using HMAC-SHA256 and constant-time comparison. Test malformed, missing, forged, altered, stale, future and boundary cases. |
| 4 | Endpoint and validation | POST /api/payments/webhook uses provider authentication without a user JWT. Check event ID, payment.succeeded, order UUID and integer amount. Verify error shape and no writes on invalid requests. |
| 5 | Transaction and replay | Lock the order, check status and total, enforce unique event ID and one success per order. Persist payment and history atomically. Prove rollback and unchanged state on rejection. |
| 6 | Order integration and races | Verify acceptance fails before payment and succeeds only with a separate restaurant action afterward. Race duplicate IDs, separate IDs, acceptance and cancellation. Inspect persisted counts and state. |
| 7 | Signing helper and documentation | Exercise the signed example against real HTTP. Verify OpenAPI, README and separation of local, CI and evaluator secrets. |
| Gate | Integration and regression | Run full checks, Docker smoke tests and credential checks. Record failures, retries, omissions and remaining gaps. Publication and Phase 6 require separate approval. |

### Verification log

- Owner approved starting Phase 5. Task 1 review confirmed integer minor units, explicit restaurant acceptance, the order lock, paid_before_acceptance, provider event primary key, one_successful_payment and payment_order_amount. The current API needs raw body capture. Await owner decisions on the timestamp window, response codes and late payments. No runtime tests run during contract review.
- **1 passed.** Owner approved both recommendations. Accept signatures within ±300 seconds inclusive. Use 401 for missing, malformed, invalid or stale signatures, 400 for invalid payload, 404 for unknown order and 409 for mismatched amount, duplicate provider ID, second success or payment after cancellation. Success returns 200 with the order still PLACED pending explicit restaurant acceptance. Preserve existing cancellation rules if payment wins. No refunds or reconciliation. Schema and brief review above confirms compatibility.
- **2 passed.** Added an independent randomly generated PAYMENT_WEBHOOK_SECRET to ignored .env. Strict incremental tsc and node --env-file=.env --input-type=module checks verified fresh init, no overwrite, missing/blank/placeholder secret rejection and exact raw bytes including UTF-8, spaces and CRLF on a deliberately invalid login (400). docker compose config --quiet and actionlint 1.7.7 passed. CI masks a separate random key. Hosted execution awaits publication.
- **3 passed.** Strict incremental tsc and node --test tests/payments/signature.check.js passed 3/3. Verified exact raw bytes, inclusive ±300 seconds, rejection at ±301 seconds, missing keys, wrong key, altered timestamp/body, malformed hex, repeated headers and wrong signature version.
- **4 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js passed twice, including the added malformed JSON case. Fastify rejected invalid signatures with 401 and invalid fields or JSON with 400, returned matching request IDs and preserved the pending order with no payment rows. Correctly signed UTF-8 and CRLF input without a JWT reached the temporary 503 handler. Successful persistence follows in task 5.
- **5 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js passed. Verified 404 unknown order, 409 mismatched amount, injected 500 on the final history write with full rollback, successful retry, one system history entry, payment SUCCEEDED while PLACED, and 409 with unchanged state for repeated delivery, second payment and ID reuse across orders.
- **6 passed.** node --env-file=.env tests/database/verify.js passed after switching order lifecycle tests from SQL payment fixtures to signed webhook requests. Eight concurrent duplicates and eight distinct events targeting one order each produced one 200 and seven 409s. One event ID across two orders paid exactly one. Verified acceptance history after payment, cancellation ordering, rejection of late payments, SQL counts and all prior order tests. Rider assignments still use isolated fixtures.
- **7 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js passed. Verified Swagger request schema, required X-Signature, no bearer requirement and documented responses. scripts/send-payment.js paid a real loopback HTTP order on the isolated server. A Node ValidationPipe probe checked the README JSON and matching CLI arguments. No deployment credentials published.

### Phase 5 integration and regression gate

- Gate attempt 1 ran npm.cmd run check. ESLint reported no-undef for fetch and AbortSignal in scripts/send-payment.js. Formatting, type, migration, build, Jest, Node and database checks were skipped by the failed lint step. Qualified both Node globals through globalThis and retried.
- Gate retry npm.cmd run check exited 0. ESLint, formatting, type checks, migration checks and build passed. Jest passed 18/18 with the existing VM modules warning. Node tests passed 9/9, including all 288 order transition cases. No skipped tests. PostGIS checks passed for migration, constraints, rollback, order and payment concurrency, auth, Swagger and the signed CLI. npm.cmd audit reported zero known vulnerabilities.
- docker compose --progress quiet up -d --build --wait --wait-timeout 150 api passed. Both services healthy, API UID 1000. docker compose run --rm --no-deps -T api node --input-type=module verified an isolated real HTTP order, unpaid acceptance 409, altered bytes 401, signed payment 200, replay 409, unchanged PLACED and explicit acceptance 200. Temporary database removed.
- Node fetch verified both health endpoints and both docs URLs returned 200, invalid signature 401 and disabled evaluation hook 404. docker compose logs --tail 60 api included the route without the test header or body markers. git diff --check passed and a literal scan found no local credentials or evaluator secret prefix in the proposed files.
- **All seven tasks passed locally.** Ten modified files cover configuration, CI, setup, order integration and documentation. Eight new files implement and test payments and the signing helper. No new dependencies or schema changes. Event IDs allow 1–255 characters excluding whitespace and control characters. The helper targets loopback only.
- **Gaps.** Hosted checks await publication. No deployment or assessment secret configuration was performed. Refunds and reconciliation remain outside the mock workflow. Assignment fixtures remain until dispatch. Phase 6 requires separate approval.

### Phase 5 publication

The owner approved the 18 Phase 5 files. Require a matching staged manifest, clean whitespace and credential checks, matching remote SHA and successful hosted checks including payment races and database cleanup. The pre-publication rerun of node --test tests/payments/signature.check.js passed 3/3.

The 18 staged files matched. git diff --cached --check and the credential scan passed. git push origin main and git ls-remote confirmed 3f4fc569bf33ec7819c6d4abd52d8a9ec54bef3d. gh run watch 50886028880 --exit-status and gh run view --log verified the same SHA and all 12 steps including teardown in 61 seconds. Jest passed 18/18 and Node passed 9/9. PostGIS, signature validation, rollback, replay, concurrent payments, order integration, OpenAPI and the signing helper passed. No failed or skipped steps. Two esbuild-kit deprecation warnings and the VM modules warning remain. The full suite ran on GitHub and was not repeated locally during publication.

## Phase 6 • Rider location

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Contract | Compare the exact route and freshness rule to the schema. Confirm the request, response, permissions and radius with the owner. |
| 2 | Authenticated pings | Verify valid first and repeat writes, coordinate boundaries, invalid payloads, missing JWTs, wrong roles and unrelated rider IDs. Rejections must leave data unchanged. |
| 3 | Heartbeat and concurrency | Check WGS84 longitude and latitude, one latest row per rider, server time, concurrent updates, offline at 60 seconds and recovery after the next ping. |
| 4 | Nearest available riders | Verify radius settings and distance order, deterministic ties, offline exclusion and pending or accepted slot usage. Include partially occupied riders once and exclude full riders. Leave reservations to dispatch. |
| 5 | Spatial plan and ingestion | Inspect the actual candidate query plan on a selective dataset. Measure authenticated HTTP writes for 100 riders pinging every five seconds. Record request count, errors, latency percentiles and stored rows against the proposed 200 ms p95 goal. |
| 6 | Documentation | Verify OpenAPI and README examples, configuration, freshness rules, privacy and benchmark reproduction. |
| Gate | Integration and regression | Run full checks, Docker smoke tests and credential checks. Record outcomes and gaps. Publication and Phase 7 require separate approval. |

### Verification log

- Phase 6 start approved. Task 1 review confirmed POST /api/riders/:id/location, five-second pings, the 60-second cutoff, validated coordinate fields, a rider-keyed latest row and existing PostGIS geography and heartbeat indexes. The earlier spatial test covers a simpler radius lookup. The capacity-aware query needs its own verification. Awaiting owner decisions on the contract and search radius. No application tests run during this review.

- Task 1 update. The owner delegated the ping contract. Use only numeric lat and lng from the rider's own authenticated request, no admin or timestamp overrides, database heartbeat and HTTP 200 with rider_id and last_seen_at. The owner requested a different radius or selection policy. The earlier 5 km proposal is unapproved. Await clarification before completing task 1. Documentation only, no runtime changes or application tests.

- **1 passed.** The owner confirmed the configurable 5 km radius, superseding the earlier question. Include the boundary, measure from restaurant pickup, exclude riders silent for 60 seconds or without free slots and break distance ties by rider ID. Verified the rider-only route and heartbeat contract above against the brief and existing geography index. No schema changes required.

- Task 2 attempt 1. Incremental tsc passed. node --env-file=.env tests/database/verify.js failed on timestamp formatting. Drizzle returned PostgreSQL text with microseconds instead of ISO UTC. Later assertions and order/payment checks did not run. Normalize the response to ISO UTC milliseconds while retaining database precision.

- **2 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js retry passed. Verified first and repeat POSTs, both coordinate extremes, correct longitude/latitude, ISO timestamp, response keys, wrong roles including admin, unrelated rider, invalid UUID, anonymous/invalid JWT, invalid and extra fields, matching request IDs and no changes on rejection. Existing database, auth, order and payment checks passed.

- **3 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js passed. Tested the shared SQL predicate at exactly 59, 60 and 61 seconds, recovery after stale data, ten concurrent authenticated pings bounded by database times, one final WGS84 row with a complete coordinate pair, latest timestamp and a subsequent update.

- Task 4 attempt 1. Incremental tsc passed. node --env-file=.env tests/database/verify.js excluded a projected rider at 5,000 m. Later assertions did not run. A docker compose exec psql probe confirmed ST_Distance returned 5000 while ST_DWithin at 5000 returned false. Added 1 mm to the indexed prefilter only and enforced the exact limit with ST_Distance. Tightened the outside test to 5,000.0005 m.

- **4 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js retry passed. Verified default and alternate meter radii, invalid settings, exact boundary inclusion, 0.5 mm outside exclusion, distance order and UUID ties, offline exclusion, partial capacity without duplicates, pending plus accepted exhaustion and recovery after release. Query is internal and makes no reservations.

- **5 passed.** node --env-file=.env tests/database/verify.js used EXPLAIN ANALYZE on the actual capacity-aware query with 3,000 distant riders added. The planner used rider_position_gist without forced settings and the correct candidates remained. npm.cmd run bench:location measured 100 staggered riders, six rounds at five-second intervals, localhost HTTP and Docker PostGIS. 600 requests in 29.959 s, zero errors, p50 7.62 ms, p95 12.74 ms (under 200 ms), p99 133.91 ms. SQL verified 100 rows and all final positions. This local result does not predict production throughput.

- **6 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js verified bearer auth, POST-only location path, schema fields, date-time response and error codes. docker compose config --quiet passed. Node ValidationPipe and ISO date checks passed on README examples. README includes the tested benchmark command. Database design documents the inclusive search and reservation boundary.

### Phase 6 integration and regression gate

- Gate attempt 1 ran npm.cmd run check. ESLint passed. Prettier flagged only six untracked local skill files. Type, migration, build, Jest, Node and database checks did not run in this attempt. Excluded .agents/skills/ from project formatting to preserve the owner's local skill content. No application or test files excluded.

- Gate retry npm.cmd run check exited 0. ESLint, formatting, strict types, Drizzle checks, build, 18/18 Jest tests and 9/9 Node tests passed. No skipped tests. Existing experimental VM modules warning remains. PostGIS migration, auth, location, spatial plan, order, payment, rollback, concurrency and OpenAPI checks passed. npm.cmd audit reported zero known vulnerabilities. git diff --check passed with line-ending warnings. Literal scan found no local credentials or evaluation secret prefix in the 16 proposed files.

- docker compose --progress quiet up -d --build --wait --wait-timeout 150 api passed. Both services healthy, UID 1000 and default radius 5000 verified. docker compose run --rm --no-deps -T -e DISPATCH_RADIUS_METERS=1000 api node --input-type=module used a temporary migrated database and loopback API. Confirmed 401/403/400/200, ISO heartbeat, 1 km override, movement into range and no coordinate or bearer markers in captured logs. Removed temporary database. Node fetch verified both health probes and docs endpoints returned 200, the ping appeared in Swagger and disabled evaluation returned 404.
- **All six tasks passed locally.** Ten modified and six new files cover the location module, benchmark, integration tests, Compose settings, documentation and formatter exclusion. No new dependencies or migrations. No hosted run before publication. No worker, reservation logic, live tracking or production-scale load tested. Phase 7 requires separate approval.

### Phase 6 publication

The owner approved the 16 Phase 6 files. Verify staged paths, whitespace and credential exclusions. Confirm remote main and the push workflow match the new commit. Verify hosted location checks, regressions and database cleanup before reporting.

The 16 staged paths matched. git diff --cached --check and the credential scan passed. git push origin main and git ls-remote confirmed ae511198d44c7510e5e3855ea1d1d63e55ab1c19. gh run watch 50890021786 --exit-status and gh run view --log verified the matching SHA. All 12 steps passed including database cleanup. The job took 50 seconds. Jest passed 18/18 and Node passed 9/9. PostGIS checks passed for authenticated concurrent pings, freshness, recovery, radius, capacity, GiST usage, OpenAPI and prior order and payment behavior. No failed or skipped steps. The benchmark ran locally only. Two esbuild-kit deprecations and the VM modules warning remain.

## Phase 7 • Dispatch

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Dispatch contract | Verify existing READY transaction, lock order, slot constraints and evaluator routes. Confirm retry policy, rider actions and eligibility at acceptance. |
| 2 | Durable queue | Prove READY commits exactly one dispatch job and no HTTP-side offer. Verify due ordering, SKIP LOCKED claims, rollback recovery and safe handling of obsolete jobs. |
| 3 | Selection and reservation | Recheck paid READY state, freshness, distance and free capacity under lock. Verify nearest eligible selection, deterministic ties, one active order and slot, atomic pending offer, 30-second deadline, timeline and expiry job. |
| 4 | Offer retrieval | Verify GET /api/riders/:id/offers returns exactly the required envelope for the authenticated rider, including empty lists. Exclude expired and closed offers. Deny unauthorized access. |
| 5 | Acceptance | Check ownership and database time after locks. Verify acceptance strictly before expiry, one assignment, unchanged READY status, rejection of late or conflicting actions and correct slot occupancy. |
| 6 | Rejection, expiry and retries | Verify slot release, next eligible rider, no-candidate backoff, prior rider rules and stale timeout safety. Check a real 30-second timeout. |
| 7 | Worker runtime | Run the separate worker with the existing database and app image. Verify automatic processing, idle behavior, graceful shutdown and queued work after restart. |
| 8 | Lifecycle and concurrency | Exercise signed payment through READY, offers, assigned pickup, delivery and cancellation. Race workers and rider actions in PostGIS and assert no duplicate assignments, over-capacity or late acceptance. |
| 9 | Documentation | Verify Swagger, examples, environment settings, process startup, lock order, timeout and retry descriptions. |
| Gate | Integration and regression | Run full checks, isolated Compose smoke tests and credential checks. Record timings, failures, retries and gaps. Publication and Phase 8 require separate approval. |

### Verification log

- Phase 7 start approved. Task 1 review confirmed the existing READY transaction inserts a DISPATCH job. Order changes lock the order before the offer, require assigned-rider pickup and close active offers on delivery or cancellation. Database indexes enforce active order and slot uniqueness. The 5 km candidate query is a snapshot. The worker must recheck eligibility. Retry policy, rider actions and acceptance eligibility await owner input. Documentation review only, no runtime tests run.

- **1 passed.** Owner approved immediate next untried rider after rejection or expiry. Retry after 2, 4, 8 then 15 seconds while READY. A timed-out rider can retry 60 seconds after expiry only if no new candidate qualifies. Never reoffer an explicitly rejected order to that rider. Rider-only accept and reject use empty POSTs, return 200 with offer_id, order_id and status, or 409 for stale actions. Recheck freshness and radius on acceptance. If ineligible, release and requeue with 409. Keep READY until pickup. Confirmed the exact GET envelope and accept route against the brief. Existing queue and slot schema supports these choices.

- **2 passed.** Strict incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed against a disposable PostGIS database. Two paid HTTP orders produced exactly two jobs and zero offers. The second transaction skipped the first claim, rollback restored the first job, a future job stayed queued and a cancelled order's job was discarded.

- **3 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. The worker took a real slot, resolved nearest ties by rider ID, skipped an occupied slot and wrote one timeline entry and expiry job at exactly 30 seconds. Forced expiry insert failure rolled the offer back and restored the job. Duplicate dispatch left one offer.

- **4 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. Exact offers envelope and fields verified with empty, pending, cancelled and past-deadline cases. Anonymous requests returned 401, other riders and non-rider roles 403, invalid ID 400.

- **5 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. Verified owner-only acceptance, unchanged READY, accepted_at before expiry, no pending listing after acceptance, 400/401/403/404 errors and 409 on repeated, cancelled, late, offline or out-of-radius actions. Confirmed committed release and redispatch on failed eligibility.

- **6 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. Verified explicit rejection, no reoffer after rejection, stale expiry harmless to replacement, retry intervals of 2/4/8/15/15 seconds by checking persisted scheduling and advancing due times, then new availability. Waited a real 30 seconds for expiry and reassignment. Verified cooldown exclusion and simulated 61 seconds elapsed for fallback eligibility.

- **7 passed.** docker compose config --quiet, incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. Separate worker processes handled work after idle polling, exited cleanly on disconnect and recovered an order queued while stopped. Local Compose database showed zero queued jobs before the runtime change. Docker image and signal checks follow at the gate.

- **8 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch verified a request blocked on a real capacity slot until after expiry returned 409, and accept/reject produced one winner. Four concurrent consumers took seven paid orders plus duplicate jobs with four available slots. No duplicate order or slot, one acceptance per offer, unrelated pickup denied, delivery released capacity and cancellation cleared remaining assignments. Freshness is evaluated after acquiring the location lock. First run passed with pg concurrent client warning during fixture insertion. Serialized only those fixture inserts and reran the same suite with all races still concurrent. It passed without the warning.

- **9 passed.** Incremental tsc and node --env-file=.env tests/database/verify.js --dispatch passed. Verified all three Swagger operations, bearer metadata, path parameters, absent request bodies, exact response fields and declared statuses. Node parsed the README example and checked paths. docker compose config --services reported db, worker and api. Updated queue, startup, locking, deadline and retry documentation.

### Phase 7 integration and regression gate

- npm.cmd run check exited 0. Lint, format, strict types, migration checks and build passed. Jest passed 18/18 and Node passed 9/9 including 288 transition combinations. No skipped tests. Existing VM modules warning remains. PostGIS, auth, location, order and payment suites passed, plus all ten dispatch checks including a real timeout, separate processes and conflicting actions. git diff --check passed with a local line ending warning. Credential scan matched no local secrets or evaluator key prefix in the proposed 15 files.

- npm.cmd audit found zero known vulnerabilities. Isolated docker compose up --build -d --wait and docker compose run --rm --no-deps -T api npm run db:migrate passed. Worker UID 1000 waited for migrations. Real HTTP smoke test created two riders, paid an order, observed nearest offer 229 ms after starting READY, rejected it, saw replacement at 1,044 ms and accepted in 36 ms. These are single observations including polling, not percentiles. Verified pickup, delivery and SQL totals of one REJECTED, one COMPLETED, one DELIVERED and no active offers. docker compose stop worker logged a clean shutdown. Removed only the isolated project and its temporary volume.
- Verified zero pending development jobs before docker compose up --build -d --wait api worker. API and PostGIS healthy, worker logged ready. HTTP readiness 200, anonymous offers 401, Swagger accept route present and evaluator disabled.
- **All nine tasks passed locally.** Seven modified and eight new files cover worker, offer API, Compose, scripts, tests and docs. No migration or new dependency. The 100-rider/300-order simulator, sustained p95 measurements and wider crash recovery tests remain for later phases. Phase 8 requires separate approval.

### Phase 7 publication

The owner approved the 15 Phase 7 files. Check the staged manifest, whitespace and credential exclusions. Verify the remote main SHA and matching push workflow, including all dispatch tests, regressions and database cleanup.

The 15 staged paths matched. git diff --cached --check and the credential scan passed. git push origin main and git ls-remote confirmed ef4819360c4ca2ada2ab891e02b670a3bae43635. gh run watch 50894383850 --exit-status and gh run view --log verified the same SHA and 12 successful steps including database cleanup in 85 seconds. Jest passed 18/18 and Node passed 9/9. All ten dispatch checks passed including expiry, restart, late acceptance and simultaneous claims, alongside the PostGIS and previous feature suites. No failed or skipped steps. Two esbuild-kit deprecations and the VM modules warning remain. The full suite ran on GitHub and was not repeated locally during publication. The 100-rider simulator remains pending.

## Phase 8 • Concurrency and recovery

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Recovery contract | Trace job claims, locks, expiry and retry paths. Confirm repair scope and repeated failure handling with the owner. |
| 2 | Locking and deadlines | Verify order, offer, slot and heartbeat locks in real PostGIS. Prove acceptance waiting past the deadline fails even if cleanup is delayed. |
| 3 | Duplicate and stale work | Run competing dispatch and expiry jobs. Verify one reservation and timeline event, no multiplication of retries and no effect on accepted or replacement offers. |
| 4 | Transaction failure handling | Inject transient conflicts and persistent failures in isolation. Prove full rollback, bounded retries, progress for unrelated orders and eventual recovery. |
| 5 | Reconciliation | Test missing dispatch and expiry jobs, concurrent repair attempts, scheduled retries, offline assigned riders and terminal orders under the agreed policy. |
| 6 | Worker crashes | Interrupt a test worker mid-transaction and after commit. Verify restart recovers uncommitted work, preserves committed results and processes overdue offers. |
| 7 | Race tests | Repeat competing claims and rider actions, including cancellation, pickup and expiry. Assert no double assignment, over-capacity, late acceptance or leaked slot using SQL and HTTP results. |
| 8 | Documentation | Document failure behavior, operator checks, recovery limits and reproducible tests. Verify examples against the implemented behavior. |
| Gate | Integration and regression | Run the complete suite and isolated Docker recovery checks. Record outcomes, failures, retries and gaps. Publication and Phase 9 need separate approval. |

### Verification log

- Owner approved starting Phase 8. Task 1 review found the Phase 7 worker claims a due job before locking its order, and transaction rollback restores the job. Offer answers lock the order, offer and slot before using the database clock. Existing tests cover graceful restart and a lock wait past expiry. Code inspection found no missing-job repair, and the worker can repeatedly reclaim a failing first job after rollback. These risks have not yet been reproduced. Await owner decisions on automatic repair and failed-job handling. No runtime changes or application tests during contract review.

- **1 passed.** Owner approved bounded automatic repair at startup and every 15 seconds for missing paid READY dispatch and pending expiry jobs. Preserve scheduled retries and accepted assignments even when offline. Briefly retry transient conflicts, then delay failed jobs with capped backoff and warnings. Never automatically cancel an order. Compared these rules with the existing claim transaction, active indexes and lock order.

- **2 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --recovery` passed on isolated PostGIS. NOWAIT returned 55P03 on order, offer and slot while acceptance waited for location. Moving the deadline into the past under order lock yielded 409 and one expiry.

- **3 passed after fix.** `node --env-file=.env tests/database/verify.js --recovery` failed with five deferred jobs instead of one. After guarding retry insertion under the order lock and restoring premature timeouts, incremental tsc and the same suite passed. Five consumers created one retry, one original offer and one replacement. Duplicate expiries and stale jobs left the replacement and acceptance intact.

- **4 passed.** `node --env-file=.env tests/database/verify.js --recovery` reproduced two consecutive failures on the same raw job with a healthy order waiting. Incremental tsc and rerun passed after worker changes. Injected PostgreSQL 40001 rolled back all writes three times, then delayed one job with a sanitized warning. The next order progressed. Injected 40P01 recovered on the next claim with one event. SQLSTATEs were injected by a test trigger, not an actual deadlock.

- **5 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --recovery` passed. Five concurrent repairs restored exactly two jobs and another pass inserted zero. Original deadline, future retry, offline acceptance and cancelled order were preserved. A worker restored a missing dispatch on startup and processed an overdue missing timeout during the next 15-second cycle.

- **6 passed.** `node --env-file=.env tests/database/verify.js --recovery` killed an isolated child holding the actual runNext transaction (NOWAIT confirmed the lock), then killed a real worker after its committed reservation. Restart restored progress, with one original creation, one overdue expiry and one replacement. No external worker or shared database was interrupted.

- **7 passed.** Scoped Prettier and ESLint on dispatch and the DB runner passed. `node --env-file=.env tests/database/verify.js --recovery` passed five rounds with five orders, five consumers and three single-slot riders each. The first pass warned about concurrent reads on a single pg client. Replaced those reads with one query and reran cleanly. HTTP races and SQL checks found no double assignment, late acceptance, excess occupancy or slot leaks.

- **8 passed.** Verified README commands against package scripts and worker behavior. Ran both documented queries via `docker compose exec -T db psql -U tomato -d tomato -v ON_ERROR_STOP=1` against local development PostGIS. Zero due groups and zero overdue pending offers. Prettier checks on both documents and `git diff --check` passed.

### Phase 8 integration and regression gate

- **Passed locally.** `npm.cmd run check` exited 0. ESLint, formatting, TypeScript, Drizzle, build, 18 Jest tests, nine Node checks, database integration, dispatch and recovery suites passed. Jest emitted the existing experimental VM modules warning. The dispatch suite exercised a real 30-second deadline. `npm.cmd audit` reported zero vulnerabilities.
- In a new isolated Compose project, `docker compose up --build -d --wait api` and `docker compose run --rm --no-deps -T api npm run db:migrate` passed. `docker compose create --no-build worker` failed because the new project only had an API image. Retried with `docker compose create --build worker` successfully. A loopback HTTP probe paid an order, marked it READY, removed its sole dispatch job via test SQL and started the worker. Logs confirmed one repair. First offer observed at 2,739 ms including startup, replacement at 2,964 ms after rejection, acceptance took 63 ms. Pickup and delivery passed. Removed only the disposable project, images and volume with `docker compose down --volumes --rmi local`.
- `git diff --check`, ignored-file checks and local secret scan passed across 13 Phase 8 paths. Changes cover worker, queue, dispatcher, repair, recovery tests and harness, package scripts and documentation. No migration or evaluator interface change. Preserve unrelated local skill files and notes when publishing.
- No full 100-rider/300-order load test, production deployment, hosted Actions or external publication in this phase gate. Timing is one smoke run. The normal development Compose services were left unchanged. Await approval for commit and push, then verify hosted checks. Phase 9 requires separate approval.

### Phase 8 publication

The owner approved the 13 Phase 8 files. Verify the staged manifest, whitespace and credential exclusions, then confirm the remote main SHA and the matching push workflow including recovery tests, regressions and database cleanup. Phase 9 requires separate approval.

All 13 paths matched. The staged secret scan and git diff --cached --check passed. git push origin main and git ls-remote confirmed 4104902fd0af5cd73ad787eecbeb3742e2d1244c. The initial connector lookup returned no runs. gh run list --commit found push run 50898289366. gh run watch --exit-status and gh run view --log verified all 12 steps passed in 116 seconds including cleanup. Jest passed 18/18, Node 9/9 and 37 integration checks passed including seven recovery checks. No skipped or failed steps. Two esbuild-kit deprecations and the VM modules warning remain. The full suite ran on GitHub instead of a second local run. Full simulator load remains pending.

## Phase 9 • Live tracking and ETA

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Contract | Verify owner access, assignment and freshness sources, promise storage and existing delivery fields. Confirm stream payload, privacy and ETA assumptions with the owner. |
| 2 | ETA | Test deterministic stage calculations, units, configuration, missing evidence and stable original promise across retries and status changes. |
| 3 | Tracking snapshot | Exercise owner isolation, pending and accepted offers, fresh and stale positions, pickup and terminal redaction against PostGIS. |
| 4 | Change signals | Verify committed status, assignment and location changes wake relevant subscribers across connections. Rollback sends nothing. Reconnect refreshes state. |
| 5 | SSE | Verify authenticated GET /api/orders/:id/track over HTTP. Subscribe before initial snapshot. Test updates, silent rider cutoff, heartbeats, reconnect, token expiry, terminal closure and disconnect cleanup. |
| 6 | Documentation | Verify OpenAPI, streaming client example, ETA limits, reconnect and proxy settings against working endpoints. |
| Gate | Integration and regression | Run complete checks and isolated Docker streaming smoke. Record results, delivery timing, failures, retries and untested conditions. Publication and Phase 10 require separate approvals. |

### Verification log

- Owner approved starting Phase 9. Task 1 review at 4104902 used git status, git rev-parse, git grep and PowerShell source inspection. The order read route permits several roles. Tracking requires a stricter customer ownership check. Only ACCEPTED offers identify an assigned rider. Locations store the latest server heartbeat. The nullable promised_at column is unused, with no preparation duration or existing notification channel. The JWT guard verifies at entry and currently returns only ID and role. Await contract choices. No application changes or runtime tests during planning.

- **1 passed.** Owner approved customer-only full SSE snapshots on connect, reconnect and change, accepted rider coordinates only while fresh, redacted terminal closure and JWT expiry. Approved 15 minutes preparation, 20 km/h, two minutes pickup and one minute handoff, a fixed promise at restaurant acceptance and unknown ETA without sufficient evidence. `git diff --check` and Prettier on PROGRESS.md passed. No runtime test needed for contract review.

- **2 passed.** Incremental `tsc -p tsconfig.json --incremental --tsBuildInfoFile dist/phase4.tsbuildinfo` and `node --env-file=.env tests/database/verify.js --tracking` passed. Verified stage units, speed override, invalid settings, missing data and the database promise against PostGIS distance. Duplicate acceptance returned 409 and READY preserved the timestamp.

- **3 passed after correction.** Incremental tsc and `node --env-file=.env tests/database/verify.js --tracking` initially failed because raw Drizzle timestamps were strings. Parsed them explicitly and reran both successfully. Checked 403/404, pending redaction, accepted GPS, 60-second offline cutoff, motion, pickup and delivery with no active rider or location in the terminal snapshot.

- **4 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --tracking` passed. Verified order-scoped notifications on restaurant status, rider acceptance and ping from independent connections. Rollback was silent. Terminated only the named listener inside the disposable database and observed reconnect refresh followed by cancellation notification.

- **5 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --tracking` passed twice over loopback HTTP. Verified 400/401/403/404, JWT expiry, headers, status, GPS, ETA, disconnect, reconnect, real 15-second heartbeat, silent cutoff, delivery, cancellation and zero remaining subscriptions. Scoped Prettier and rerun included a held first snapshot with concurrent cancellation and verified both frames. Individual ping observations were 10 and 9 ms, not a benchmark.

- **6 passed.** Scoped Prettier, incremental tsc and `node --env-file=.env tests/database/verify.js --tracking` passed. Compared the /docs-json SSE example keys to an actual snapshot and checked bearer security and errors. The loopback client verified streaming headers, reconnect and terminal handling. Proxy guidance is documented, with no external proxy deployed. The Docker gate will exercise the curl example.

### Phase 9 integration and regression gate

- **All six tasks passed locally.** `npm.cmd run check` exited 0 including lint, formatting, type checking, migration checks, compilation, all 18 Jest and nine Node tests, 20 database and API integration checks, ten dispatch, seven recovery and seven tracking checks. The existing experimental VM modules warning remains. The tracking client observed 340 ms for a ping during this run. `npm.cmd audit` reported zero vulnerabilities.
- Isolated `docker compose up --build -d --wait api worker` and `docker compose run --rm --no-deps -T api npm run db:migrate` passed. A loopback HTTP stream followed a paid order through restaurant acceptance, READY, rejection, replacement rider acceptance, pickup, movement and delivery. The first offer appeared in 540 ms. GPS reached the customer in 26 ms and ETA dropped from 459 to 80 seconds with unchanged promise. curl -N with a bearer header verified terminal reconnect, redaction and closure. `docker compose down --volumes --rmi local` removed the temporary project only. Normal development services were left unchanged.
- Verified 20 Phase 9 paths with `git diff --check`, ignored-file checks and local credential scan. Changes cover API tracking, JWT lifetime, database listener, order, rider and offer writes, ETA configuration, integration harness and docs. No new dependency or migration. Keep private notes and unrelated skills local.
- No external proxy, production deployment, hosted CI, saturation or 100-rider load test during this local gate. Individual observations do not establish a latency percentile. Travel uses straight-line distances. Existing orders without a promise are not backfilled. Await explicit approval to publish and separate approval for Phase 10.

### Phase 9 publication

The owner approved the 20 Phase 9 files. Verify the staged paths, whitespace and credential exclusions. Confirm that remote main matches the commit and that the corresponding push workflow passes tracking, regression and database cleanup checks. Phase 10 requires separate approval.

All 20 approved paths matched. Staged credential scan and git diff --cached --check passed. git push origin main and git ls-remote confirmed cd91420374c4b75c2207cb5454d9ce42ca799665. The first job lookup had no step list while queued. Retried after startup. gh run view, gh run watch --exit-status and GitHub job logs confirmed push run 50902616139 for the same SHA. All 12 steps passed in 179 seconds including database cleanup. Jest passed 18/18, Node 9/9 and 44 integration checks passed including all seven tracking checks. No failures or skips. Two esbuild-kit deprecations and the experimental VM modules warning remain. The full suite ran on GitHub and was not repeated locally during publication. Production proxy and full load testing remain pending.

## Phase 10 • AI support

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Contract | Match M7, confirm request and response fields, delay policy, privacy and live test constraints with owner. |
| 2 | Gemini configuration | Validate model and timeout settings, key isolation, disabled or missing credentials and stateless provider requests without real billing. |
| 3 | Order tools | Test customer ownership before provider calls, cross-order denial, authorized status and ETA, no identifiers or GPS sent externally. |
| 4 | Delay analysis | Test promise boundaries, timeline evidence, missing facts, stale GPS, terminal orders and each supported classification. |
| 5 | Native tool calls | Verify both Gemini function declarations, server-bound arguments, restricted tool selection and bounded requests with a test provider. |
| 6 | Grounding and fallback | Test invalid or invented responses, injection, timeout, quota and outage. Verify answers always use current server facts. |
| 7 | Customer API | Exercise POST /api/support/ask with JWT, validation, error format, both questions and documented response fields. |
| 8 | Operations | Verify classification evidence persists, admin-only bounded listing, role denial and privacy. |
| 9 | Integration and docs | Verify OpenAPI and examples, isolation under concurrent requests, failure cases and no regression in core ordering. |
| 10 | Live Gemini | With approved credentials, verify both native tool paths on synthetic orders without fallback and record any gaps. |
| Gate | Regression | Run complete checks, isolated Docker smoke and secret checks. Summarize limitations and await publication and Phase 11 approval. |

### Verification log

- **1 passed.** Owner approved {order_id, question}, {answer, status, eta_seconds, delay_reason, grounded, source} and a single Gemini tool selection with sanitized question input and server-rendered facts. Use on-demand assessments for delay questions, strict lateness after the original promise and UNKNOWN for insufficient evidence. Reviewed Google's function-calling and model documentation, the ownership checks, timeline and existing delay enum. No schema change required.

- **2 passed.** Incremental `tsc -p tsconfig.json --incremental --tsBuildInfoFile dist/phase4.tsbuildinfo`, `docker compose config --quiet` and `node --test tests/support/*.check.js` passed (1 test). Verified offline mode, model allowlist, timeout bounds, no redirects, private header and store=false using a fake transport. Recovered the completed result after turn interruption. No live calls.

- **3 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --support` passed on disposable PostGIS. Recovered the finished result after interruption. Verified ownership and role denial, 404, reread after acceptance, ETA, payment and stage history, and stripping IDs, tokens, email and coordinates. No live model requests.

- **4 passed.** Incremental tsc and `node --test tests/support/*.check.js` passed 2/2. Tested exact promise boundary and 1 ms late, payment pending, expired offers, unassigned, kitchen, pickup, delivery, stale GPS, missing history and terminal states. Stale GPS is recorded separately and never attributed as a cause.

- **5 passed.** Incremental tsc and `node --test tests/support/*.check.js` passed 3/3. Inspected mock requests for one sanitized input, two parameterless function declarations and forced selection. Rejected multiple calls, extra arguments, invalid envelopes and unknown names. Zero external requests.

- **6 passed.** Incremental tsc and `node --test tests/support/*.check.js` passed 5/5. Simulated abort after 100 ms, quota exhaustion, invalid JSON, wrong tool, outage and hostile text. Answers used stored status and offer evidence without model-authored text. No external calls.

- **7 passed.** Incremental tsc and `node --env-file=.env tests/database/verify.js --support` passed. Fastify exercised both questions, the six response fields, 400/401/403/404 and error request IDs. No mock provider call occurred before authorization and validation. Two accepted questions made two synthetic calls.

- **8 passed.** Incremental tsc, `node --test tests/support/*.check.js` (5/5) and `node --env-file=.env tests/database/verify.js --support` (3/3) passed. Verified only delay questions create assessments, evidence matches the overdue READY state, 401/403 enforcement, latest 50 cap, and absence of prompts, tokens and GPS coordinates.

- **9 passed with the original mock.** Scoped Prettier, incremental tsc, `node --test tests/support/*.check.js` (5/5) and `node --env-file=.env tests/database/verify.js --support` (4/4) passed, including concurrent owner isolation, fallback followed by cancellation and OpenAPI. No Gemini requests made.

- A preliminary provider returned HTTP 429. The API used fallback and the live selection assertion failed. Switched to Gemini and repeated the offline checks.

- **Gemini adapter verified.** Incremental tsc and `node --test tests/support/provider.check.js` passed 2/2. Verified the fixed Gemini endpoint, isolated credential header, store=false, no use of the other provider key, both parameterless tools and rejection of extra arguments, multiple calls or error envelopes. No live requests.

- **Gemini integration passed offline.** Replaced OpenAI in the support service, provider, Docker configuration, OpenAPI metadata, docs and opt-in live check. `docker compose config --quiet`, scoped Prettier, incremental tsc, `node --test tests/support/*.check.js` (5/5) and `node --env-file=.env tests/database/verify.js --support` (4/4) passed with Gemini fixtures.

- **First regression attempt interrupted by timeouts.** `npm.cmd run check` passed static, build, Jest (18) and existing Node (9) checks before the migration child timed out (ETIMEDOUT). Integration suites did not complete. Concurrent isolated `docker compose up --build -d --wait` timed out waiting for dependencies. The isolated db later reported healthy and the API and worker were still in Created state. No smoke requests ran in this attempt. Retry separately.

- **Docker retry passed.** `docker compose up --no-build -d --wait` reused the isolated build once PostGIS was healthy. Migration and the HTTP smoke passed with provider access disabled. Support tracked payment, acceptance, movement, delivery and admin denial. SSE ETA fell from 459 to 80 seconds with 23 ms observed propagation. `docker compose down --volumes --rmi local` removed the temporary project. The full regression retry started separately.

- **Full Gemini offline regression retry passed.** `npm.cmd run check` exited 0, including lint, formatting, type and migration checks, Jest, Node, database, dispatch, recovery, tracking and support. The support suite passed all five unit and four integration checks. No live requests.

- **10 passed after retry.** `node --env-file=.env tests/database/verify.js --support --live-gemini` encountered HTTP 503 twice with Gemini 3.8 Flash. Both attempts used fallback and failed the live assertion before delay selection. Gemini 3.5 Flash-Lite returned HTTP 200 with source=gemini for both synthetic questions, selecting get_order_tracking and get_delay_analysis once each.

- **Default verified.** Set the adapter, Compose, README and .env.example to gemini-3.5-flash-lite. Checked both documentation files and `docker compose config --format json` with the default and explicit gemini-3.8-flash override. The worker has no Gemini key. Incremental tsc and `node --test tests/support/provider.check.js` passed 2/2, including both outbound model values and invalid configuration rejection. No live calls.

- **Final regression passed.** `npm.cmd run check` exited 0 with provider keys disabled. ESLint, Prettier, type checking, migration checks, build, 18 Jest tests, nine existing Node tests, five support tests and 48 integration checks passed. No skipped tests reported. Existing experimental VM modules warning remains. Verified 19 publication paths against git diff and untracked support files in an ignored local manifest. No changes staged.

### Phase 10 integration and regression gate

- **All ten tasks verified locally.** Gemini 3.5 Flash-Lite is the default. Gemini 3.8 Flash remains an explicit override. The prior two successful live Flash-Lite selections verified tracking and delay analysis on synthetic orders. The final rerun used no live requests because the approved four requests were exhausted. The earlier 503 responses show that availability can vary. The fallback remains enabled.
- Final isolated `docker compose up --build -d --wait`, `docker compose run --rm --no-deps -T api npm run db:migrate` and container checks passed. Verified the default model inside the API, with real provider credentials disabled. The HTTP probe verified support through payment, assignment, motion and delivery, admin denial and SSE reconnection. Support matched tracking after ETA dropped from 459 to 80 seconds. Removed only the temporary stack with `docker compose down --volumes --rmi local`. `npm.cmd audit` reported zero vulnerabilities.
- The 19 paths cover the support module, tracking snapshot reuse, configuration, tests, README, OpenAPI and verification log. No migration or new dependency. Production deployment, full simulator load and hosted CI were not run for this local gate. Hosted verification follows publication.

### Phase 10 publication

The owner approved publication of 19 files. Verify the staged paths, whitespace and credential exclusions, then compare the commit with remote main. Confirm the matching push workflow passes support, regression and database cleanup checks. Phase 11 requires separate approval.

- Prepublication verification used `git status -uall`, `git ls-remote origin refs/heads/main`, `git check-ignore` and the approved path list. Local and remote main matched cd91420. The first scan flagged two unchanged references to local directories in existing progress entries. Verified both against HEAD. Check all contents for credentials and all additions for private references before committing.

- `git diff --cached --check`, credential and privacy checks passed. `git commit` produced bf5c467. The tree matched the verified index, and `git diff-tree` matched all 19 approved files. `git push origin main` succeeded. `git ls-remote origin refs/heads/main` matched the full commit SHA.

- [Foundation checks #10](https://github.com/rahulpoddar798/TomatoLive/actions/runs/51008328517) passed for bf5c467. Verified the push workflow, job steps and logs through GitHub Actions. All 12 steps passed, including `npm run check` and database cleanup. 18 Jest tests, 9 existing Node tests, 5 support tests and 48 integration checks passed, including all 4 support scenarios. No skipped tests reported. `npm ci` reported zero vulnerabilities and two esbuild-kit deprecation warnings. Node warned about experimental VM modules. CI used mock Gemini responses. No additional live calls were authorized. The local suite and Docker smoke already passed at the gate and were not repeated during publication. Deployment and simulator load were outside this publication. Phase 11 awaits approval.

## Phase 11 • Simulator and performance

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Isolated harness | Build and run on loopback with a fresh migrated database, evaluation actors, temporary credentials and a real worker. Verify HTTP, teardown, failure cleanup and refusal of unknown profiles. |
| 2 | Lifecycle and motion | Smoke profile creates, pays, accepts, marks READY, polls, accepts, picks up and delivers through HTTP. Check the final customer read, five-second movement, owned SSE with updated ETA and terminal privacy. |
| 3 | Invariants and measurements | Independently audit recorded assignments, slot intervals, deadlines, paid transitions, delivery and slot reuse. Prove negative cases fail, report counts and p95 with sample sizes. |
| 4 | Expiry | Let a real offer expire, require 409 on late acceptance and a different rider for the completed delivery. |
| 5 | Location stress | Verify the separate 100-rider profile with six rounds of five-second pings, latest rows and HTTP latency. |
| 6 | Saturation | With 100 moving riders, fill all 200 slots with 200 orders before releasing any, then drain and audit. |
| 7 | Evaluation load | Exercise 100 moving riders and 300 orders in two minutes, verify capacity reuse, deadlines and invariants. Confirm timing policy before implementation. |
| 8 | Documentation and regression gate | Document commands, methodology, observations and gaps. Check full regression, integration, cleanup, changed paths and exclusions. Wait for publication and Phase 12 approval. |

### Verification log

- Owner approved Phase 11 locally. Reviewed the brief, prior progress, README, schema, queue and test helpers. `git status -sb -uall`, `git rev-parse HEAD`, `node -v`, `npm.cmd -v` and `docker compose ps` confirmed bf5c467, local notes, Node 22.20.0, npm 11.14.1 and running development services. Asked about timing gates and the 120-second cutoff. Task 1 is independent of these choices.

- **1 passed.** `git diff --check` passed. The first database count and `npm.cmd run simulate -- smoke` reached ECONNREFUSED after a desktop restart. `docker compose ps -a` and `docker desktop status` confirmed the engine was down. `docker desktop start --timeout 120` and `docker compose start --wait --wait-timeout 150` restored the existing containers. `node --env-file=.env tests/database/verify.js --simulate invalid` correctly exited 1 before provisioning. Retried `node --env-file=.env tests/database/verify.js --simulate smoke` after the build. Two riders, one restaurant, one customer, a signed rider heartbeat and real worker startup and exit passed. Repeated via `node --env-file=.env --input-type=module` with an intentionally failing fetch. It exited 1 as expected. PostgreSQL counts of temporary databases were zero before and after both runs. No external model requests.

- **2 passed.** `node --env-file=.env tests/database/verify.js --simulate smoke` completed one paid order via real HTTP including the final customer read, rider-authenticated offers, five-second pings, changing pickup ETA and SSE closure without location. Observed 10.16 ms for one motion update. Scoped Prettier, `eslint scripts/simulator tests/database/verify.js --max-warnings=0` and `git diff --check` passed. Zero disposable databases remained. An inspection of a nonexistent signature.ts path was corrected by inspecting the payment module files.

- **3 passed.** Scoped Prettier and `node --test tests/simulator/*.check.js` passed 4/4 including intentionally broken histories, immediate slot reuse and nearest-rank timing. `node --env-file=.env tests/database/verify.js --simulate smoke` passed with one paid lifecycle, one assignment, zero expired offers and one peak slot. READY to first offer 150.82 ms, HTTP acceptance 235.92 ms, three ping samples with p95 38.59 ms and one SSE observation of 23.94 ms. Smoke observations do not establish load performance.

- **4 passed.** Scoped Prettier and `node --env-file=.env tests/database/verify.js --simulate timeout` passed. One real 30-second expiry, HTTP 409 for the original rider, one different rider accepted and delivered. One peak slot, 16 pings and a terminal SSE response. No clock edits or direct database writes.

- **5 passed.** Reused the isolated location profile `npm.cmd run bench:location`. Six rounds over 29.972 s produced 600 authenticated pings, zero errors and 100/100 latest rows. Latency p50 8.07 ms, p95 22.51 ms, p99 62.68 ms. No temporary databases remained.

- **6 first run, correctness passed and two timing targets missed.** `node --env-file=.env tests/database/verify.js --simulate saturation` delivered 200/200 with 200 simultaneous occupied slots, no overlaps or expiries, in 19.14 s. p95 in ms was 560.27 READY to first offer, 262.95 acceptance, 692.40 for 400 pings and 1528.90 for 20 SSE observations. All 100 riders were scheduled in the first second of each five-second interval, clustering movement and delivery. Repeat with staggered initial phases throughout the full interval while retaining 100 moving riders, five-second cadence and the 200-reservation barrier.

- **6 staggered run failed.** The same saturation command exited 1 on HTTP 500 during delivery. Read-only counts showed 160 delivered and 40 picked up. PostgreSQL logs showed no matching server error. Concurrent completions could reset the simulator stop flag after failure and delay teardown until the deadline. The temporary database was removed. Fix the stop flag, inspect only sanitized failure categories, then rerun without retrying failed HTTP requests.

- **6 reruns.** Made shutdown one-way. Two saturation reruns via `node --env-file=.env --input-type=module` with a process-only error category probe passed. No failed requests or diagnostic exceptions. Both verified 200/200 deliveries, 200 simultaneous reservations, zero overlaps, zero late accepts, zero expiry and all 20 sampled streams. Run A took 24.760 s with p95 in ms of 1333.06 to first offer, 600.65 acceptance, 420.45 location (576 samples) and 142.12 tracking. Run B took 24.604 s with p95 603.76, 1764.96, 969.55 (573 samples) and 663.35 respectively. The earlier 500 has no confirmed cause. Two subsequent passes do not establish a fix for the HTTP failure. Asked the owner how to treat the missed targets and the two-minute cutoff before task 7.

- **6 correctness verified with a remaining reliability gap.** Scoped ESLint, Prettier check, `git diff --check` and temporary database count (0) passed. Owner approved mandatory correctness and advisory timing goals, with further investigation via paced load. **7 criteria** use 300 starts 400 ms apart across 120 seconds. Count starts and HTTP confirmations by the cutoff separately from the last customer verification. Require all starts within the window, 300 verified deliveries within 180 seconds, at least 100 slot reuses, no overlap or late acceptance, and 30 tracked orders. Compare p95 against the four proposed targets. No additional model calls, publication or Phase 12.

- **7 passed with one timing miss.** Scoped Prettier and `node --test tests/simulator/*.check.js` passed 6/6. `node --env-file=.env tests/database/verify.js --simulate load` passed. At 120 s all 300 had been submitted, created and made READY, 298 had assignments and pickups and 288 had customer-confirmed delivery. All 300 were confirmed after 5.136 s of drain. Audit found 300 assignments, 23 peak slots, 219 slot reuses, zero overlaps, late accepts or expiries. p95 in ms was 277.13 READY to first offer (300), 283.75 acceptance (300), 218.18 location (2,603) and 123.30 tracking (30). No HTTP failure. Location was 18.18 ms over target vs 22.51 ms standalone. Bursty saturation and combined polling, motion and dispatch show higher latency than isolated motion. The root cause of the earlier HTTP 500 is unconfirmed.

### Phase 11 integration and regression gate

- **8 regression.** `npm.cmd run check` exited 0 with model keys disabled. Lint, formatting, type checking, migration checks, build, 18 Jest and 20 Node tests passed, including six simulator tests. No skipped tests reported. Existing VM modules warning. The output filter counted 46 integration lines because it excluded two OpenAPI test names containing the word bearer. Verified those names with `git grep` and scheduled focused reruns.
- **8 profiles.** `npm.cmd run simulate -- smoke` passed after building (5.051 s). `node --env-file=.env tests/database/verify.js --simulate timeout` passed (35.062 s, one expiry). The same command with `saturation` delivered all 200 with 200 peak slots in 18.557 s. p95 in ms was 585.20 READY to offer, 259.49 acceptance, 204.09 location (472 samples) and 44.81 tracking (20 samples). Only location missed. No temporary databases remained. Task 7 used the same simulator code for the paced profile.

- **8 verified locally with gaps.** `node --env-file=.env tests/database/verify.js` passed 20 checks and the same command with `--tracking` passed 7, including both omitted names. Confirmed 48 integration checks overall (20 base, 10 dispatch, 7 recovery, 7 tracking, 4 support). The eight files cover the package command, database harness, three simulator modules, audit tests, README and progress log. No production logic, schema or dependency changes. Final README formatting, `git diff --check`, ignored file checks and the credential scan passed. No temporary databases remained.
- Correctness gates passed on final runs. One earlier saturation HTTP 500 is unresolved and location p95 remains above target in combined traffic. No production or remote load tests, live Gemini calls or hosted workflow run for this unpublished change. The profiles exercise the local API and worker against Docker PostGIS. Await approval to publish and a separate decision before Phase 12.

### Phase 11 publication

The owner approved eight files for publication. Verify the exact paths, exclude private notes and credentials, run the simulator unit tests and check staged whitespace. Confirm remote main matches the new commit and the corresponding push workflow completes successfully, including database cleanup. Phase 12 requires separate approval.

- A local checkpoint helper initially failed to parse before changing files. Corrected it and verified the approval record. `git status -sb -uall`, `git rev-parse HEAD`, `git ls-remote origin refs/heads/main` and `git check-ignore` confirmed the base bf5c467, an empty index and private file exclusions. The eight paths matched, the credential scan and `git diff --check` passed and `node --test tests/simulator/*.check.js` passed 6/6 with none skipped.

- **Published at [ddd915b](https://github.com/rahulpoddar798/TomatoLive/commit/ddd915b500c51b59b0fdaa3d6ec78405471567ae).** The staged content and credential checks, `git diff --cached --check`, `git commit` and `git push origin main` passed. Verified the committed tree, eight approved paths and matching SHA using `git rev-parse`, `git diff-tree` and `git ls-remote origin refs/heads/main`.
- **[Foundation checks #11](https://github.com/rahulpoddar798/TomatoLive/actions/runs/51016441915) passed.** Verified the push workflow by commit, job steps and logs. All 12 steps succeeded, including `npm run check` and database cleanup. 18 Jest, 20 Node (including all six simulator tests) and 48 integration checks passed with no skips reported. npm reported zero vulnerabilities, two esbuild-kit deprecation warnings and Node reported its experimental VM modules warning. CI excludes the separate local simulator workloads. No repeat load or live Gemini requests during publication. The local p95 misses and earlier HTTP 500 remain open. Phase 12 awaits approval.

## Phase 12 • Rate limits and metrics

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Scope and baseline | Check the brief, traffic patterns, route coverage, JWT and error handling. Establish a pre-change test baseline. Confirm storage, scope and metrics decisions with the owner. |
| 2 | Limiter | Verify burst and sustained limits, deterministic refill, integer retry delay, independent identities and operations, bounded state and safe cleanup. |
| 3 | HTTP enforcement | Exercise authenticated and public routes as approved. Verify role checks, isolation, 429 error and Retry-After, no blocked side effects, concurrent requests, recovery and evaluator compatibility. |
| 4 | Operational metrics | Confirm HTTP totals, rejects, errors, latency and live tracking lifecycle using bounded labels. Verify queue state against a disposable database. Test access restrictions, privacy and failures. |
| 5 | Documentation and integration | Document limits, retry behavior, metrics and deployment constraints. Verify OpenAPI, real API behavior, evaluator hooks and privacy. Include automated checks in CI. |
| Gate | Regression and load | Run the full suite and local simulator, check mandatory correctness, compare timings and report gaps. Review exclusions and await approval to publish or start Phase 13. |

### Verification log

- Approved to start Phase 12 locally. `git status -sb -uall`, `git rev-parse HEAD` and `git log -1` confirmed ddd915b on main with the local progress record and existing skills. `node -v`, `npm.cmd -v` and `docker compose ps` confirmed Node 22.20.0, npm 11.14.1 and healthy API and PostGIS with a running worker. No previous rate limiter or metrics module found in source. Asked the owner about policy, storage and format.

- **1 passed.** Owner approved bounded process-local limits by verified actor and operation, source IP for login and evaluation, exempt probes, docs and webhook, HTTP 429 with Retry-After and admin-only JSON metrics. Inspected controller routes, AccessGuard, exception filter, queue schema, SSE and simulator. Riders poll every second and ping every five seconds. The fleet profiles include ten restaurants. `git diff --check` passed, `node --test tests/auth/tokens.check.js tests/simulator/*.check.js` passed 9/9 and `npm.cmd test` passed 18/18 with the existing VM modules warning. No temporary databases remained.
- **2 criteria.** Use a separate bucket per operation and identity. Spend one token synchronously, restore continuously using monotonic time and report whole seconds rounded up. Test exact refill, non-extending rejections, actor and operation isolation, bounds with live entries, expiry and a two-minute polling and order workload. No new dependencies.

- **2 passed.** Scoped Prettier, `tsc -p tsconfig.json --incremental --tsBuildInfoFile dist/phase12.tsbuildinfo` and `node --test tests/operations/*.check.js` passed 4/4. Simulated two minutes at ten offer polls per second, five-second pings, 300 creates and 600 restaurant updates. Tested the 16,384-per-operation cap with a two-entry instance, non-extending retry waits and exact refill boundaries.
- **3 criteria.** Apply policies after JWT and role checks. Test concurrent requests and independent actors, same subject with a fresh token, role denial, path and header changes, 429 shape, Retry-After and recovery. Verify blocked actor creation and rider updates leave the database unchanged. Confirm probes, documentation and signed payment callbacks remain accessible.

- **3 passed.** Scoped Prettier, incremental tsc and `node --env-file=.env tests/database/verify.js --operations` passed 3/3. Concurrent login and location bursts hit their exact limits. Checked HTTP 429, whole-second Retry-After, no-store, request ID, role enforcement, untrusted forwarding headers, changed tokens and path parameters, refill, independent actors and operations, and unchanged database rows after rejection. Probes, Swagger, order creation and a signed webhook passed.
- **4 criteria.** Count requests, 4xx, 5xx and 429 responses per bounded operation. Report recent p95 latency with a fixed sample bound, active SSE connections and live dispatch queue counts. Confirm opened and closed streams, scheduled vs due jobs, failures returning sanitized 503, admin-only access, no-store, bounded labels and exclusion of actor, IP, order, prompt and token data.

- **4 resumed.** Reviewed the diff and local handoff. The earlier integration process ended without a recoverable exit status. Docker was unavailable on resume. `docker desktop start --timeout 150` and `docker compose start --wait --wait-timeout 150 db` restored PostGIS. No temporary databases existed. Incremental tsc, `node --test tests/operations/*.check.js` (6/6) and `node --env-file=.env tests/database/verify.js --operations` (6/6) passed, including cancellation, queue counts, 401 and 403 access, 429 and 503 counters. Before closing task 4, require the stream gauge to recover after a client disconnect and verify due expiry counts after advancing an expiry job's schedule in the disposable database.

- **4 passed.** `node --env-file=.env tests/database/verify.js --operations` passed all six expanded checks. The HTTP stream count returned to zero after both a client abort and a terminal order event. Exactly two opens were recorded. Verified zero due expirations when scheduled, one when overdue and a positive age.
- **5 criteria.** Document the actual burst and refill for every route, exemptions, process scope, proxy behavior, retry guidance and JSON fields. Derive OpenAPI 429 responses from the runtime policy. Verify all routes and exemptions, existing evaluator JSON, live HTTP headers and admin metric privacy. Integrate the focused checks into `npm run check` and rerun them before the load gate.

- **5 passed.** Scoped Prettier, incremental tsc, `npm.cmd run test:operations` (6 unit and 7 integration checks) and `git diff --check` passed. The live loopback server verified 429 headers, successful admin retry, rejection totals, all 15 OpenAPI policies, exemptions and example JSON. Added the suite to the existing CI check command. Reviewed the README table against the policy map and documented single-process and proxy limitations. No test databases remained.
- **Gate criteria.** Require success from `npm.cmd run check`, isolated smoke, real timeout, location-only, 200-order saturation and 300-order paced profiles with limits active. Verify no unexpected 429, dropped assignment, overlap, over-capacity or late acceptance. Compare advisory p95 timings, record all attempts and limitations, check cleanup and review the public file list. No publication or Phase 13 without approval.

- **Regression passed.** `npm.cmd run check` exited 0 with 18 Jest tests, 26 Node tests (15 existing, 5 support and 6 operations) and 55 integration checks (48 existing and 7 operations). Lint, formatting, types, migration checks and build passed. No skipped tests reported. The existing experimental VM modules warning remains. Public content scan matched 18 project paths and excluded private records. The regression ran to completion without interruption.

- **Smoke, expiry and location passed.** `node --env-file=.env tests/database/verify.js --simulate smoke` delivered one in 5.064 s. The same command with `timeout` delivered one after exactly one expired offer and the expected HTTP 409 in 35.040 s. No p95 misses in these profiles. `node --env-file=.env tests/database/verify.js --benchmark-location` ran 600 pings in 29.963 s with zero errors and 100/100 latest rows. Location p95 was 10.01 ms (previous local observation 22.51 ms).

- **Saturation passed.** `node --env-file=.env tests/database/verify.js --simulate saturation` verified 200 simultaneous slots and 200/200 assignments and deliveries in 15.442 s. No unexpected 429s, overlaps, capacity violations, late acceptances or expiries. The p95 values in ms were 374.04 READY to offer, 172.19 acceptance, 97.73 location (409 samples) and 38.56 tracking (20 samples). All were below the targets. The Phase 11 HTTP 500 was not reproduced.

### Phase 12 integration and regression gate

- **Paced profile passed.** `node --env-file=.env tests/database/verify.js --simulate load` with limits enabled verified 300 orders and 100 moving riders. All 300 reached READY by 120 s, 299 were assigned and picked up, and 288 were customer-confirmed. All 300 were confirmed after 5.233 more seconds. Verified 300 assignments, 16 peak slots, 255 slot reuses, zero expiry, zero assignment or capacity violations and no unexpected 429s.
- p95 in milliseconds for READY to offer, acceptance, location and SSE was 220.69, 33.55, 15.90 and 35.61 respectively (300, 300, 2,605 and 30 samples). The previous paced run recorded 277.13, 283.75, 218.18 and 123.30 ms. All four targets were met in both final fleet profiles. Local load varies. The earlier Phase 11 HTTP 500 remains unexplained.
- **All five tasks passed locally.** The full check passed 99 tests and integration checks. The five local simulator and benchmark profiles passed separately. `docker compose exec -T db psql` confirmed zero temporary databases. `git diff --check`, `git check-ignore` and review of 18 paths confirmed local exclusions. Changes cover the limiter and metrics, API and tracking integration, Swagger, test harness, tests and documentation. No schema or dependency changes. Limits and HTTP counters reset on restart and are independent per instance. No live provider, remote load, production deployment or hosted CI run for this local change. Await approval before publishing and before Phase 13.

## Phase 13 • Two-order batching

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Baseline and delivery failure | Verify the unpublished Phase 12 worktree, inspect delivery and slot locking, rerun the historical saturation scenario and a smaller lifecycle with synthetic actors. Distinguish database pool waits from transaction errors where observable. Record uncertainty. |
| 2 | Policy and route calculation | Confirm the pairing policy, detour threshold and rider workflow. Verify disabled behavior, pickup precedence, valid and invalid routes, equality boundaries and deterministic selection. |
| 3 | Pairing and concurrency | Preserve per-offer acceptance, deadlines, capacity and nearest-rider dispatch. Verify concurrent acceptance, rollback and no duplicate or overlapping batches. |
| 4 | Lifecycle and tracking | Verify rider access and sequence, both ETAs, individual cancellations, terminal cleanup, location privacy and unchanged evaluator responses. |
| 5 | Documentation and gate | Verify OpenAPI, regression, race and load tests with the flag off and paired lifecycle integration with it on. Report gaps and wait for authorization. |

### Verification log

- Owner authorized local Phase 13 on ddd915b while Phase 12 remains unpublished. Reviewed AGENTS.md, brief, handoff, progress, `git status -sb -uall`, history, manifest and `git diff --check`. All 18 paths present, index empty, local skills untouched. Asked for the pairing, detour and stop policy.
- **1 baseline.** Historical input was a capacity-two rider completing both picked-up orders in parallel during the 200-order saturation test. Expected HTTP 200, observed 500 from the status POST inside `deliver` in scripts/simulator/lifecycle.js. Inspect pool wait vs transaction errors in `OrdersService.change` without logging request data. Initial `docker compose ps -a` failed because the local Docker engine was stopped.

- The owner delegated all three choices. Use default-off same-rider and same-restaurant pairing of two accepted READY orders, compare both delivery sequences with a configurable 300-second maximum extra ETA including handoff, and enforce both pickups before ordered delivery. Add an owning rider route lookup. Keep incompatible orders independent, release only the cancelled order and preserve original promises. Existing offer and customer contracts stay unchanged.

- **1 passed with an unresolved historical failure.** `docker desktop start --timeout 150`, `docker compose start --wait --wait-timeout 150 db` and incremental `tsc -p tsconfig.json --incremental --tsBuildInfoFile dist/phase13.tsbuildinfo` passed. The existing API and worker containers were stopped. `node --env-file=.env --input-type=module` ran the disposable `--simulate saturation` verifier with temporary instrumentation of pg Pool.connect and the exception filter. All 200 delivered in 22.532 s, peak waiters 78, maximum observed pool acquisition 610.56 ms, zero pool or API failures. p95 ms was 692.03 to offer, 501.78 acceptance, 441.62 location and 452.55 tracking. Acceptance and location missed their advisory targets. `node --env-file=.env tests/database/verify.js --simulate smoke` passed in 5.085 s. Neither run reproduced the 500. No evidence distinguishes the original cause. Leave pool and exception handling unchanged.
- **2 criteria.** Default creation off. Test invalid settings, both stop permutations, exact detour limit including handoff, rejection one second below the limit, tie-breaking and an independent case with distant destinations. Use the same distance and speed assumptions as tracking.

- **2 passed.** Scoped Prettier, incremental tsc and `node --test tests/batching/*.check.js` passed 3/3 covering both permutations, stable equal-distance order, default off, invalid settings, handoff and fractional travel at the boundary and incompatible destinations.
- **3 criteria.** Persist at most one live pair per rider, using existing slot and order uniqueness. Serialize pairing and assigned status changes on the rider without locking the other order for update. Verify migrations on a disposable database, concurrent acceptances, rollback and retries, three-slot competition, independent offers, different restaurants, distance, flag off, pickup races and expiry. No changes to worker candidate selection.

- **3 passed.** `drizzle-kit generate --name delivery_batches` produced migration 0003, the journal entry and snapshot. `npm.cmd run db:check`, scoped Prettier, incremental tsc and `node --env-file=.env tests/database/verify.js --batching` passed 4/4 integration checks on a fresh database. Verified three concurrent accepts, duplicate rejection, failed insertion rollback and retry, separate kitchens, excessive detour, pickup, disabled creation, expiry and a pickup/acceptance race. The intentional HTTP 500 from a test constraint is unrelated to the earlier load failure.
- **4 criteria.** Expose the ordered pair only to the owning rider. Require both pickups, reject second-first delivery with 409 and no mutation, serialize route changes and release only the closed order. Verify both customers' SSE updates, direct and extra-leg ETAs, unchanged promises and no sibling fields, independent delivery and permitted cancellation, fresh vs stale GPS, and behavior across API restarts.

- **4 passed.** Incremental build, scoped Prettier and `node --env-file=.env tests/database/verify.js --batching` passed the original 4/4 and then 7/7 expanded checks. Verified owning rider access and 401/403 denials, pickup precedence, uppercase out-of-order ID rejection, active route recovery after restart with new pairing off, separate live HTTP streams, both ETAs, stale GPS redaction, unchanged promises, 409 rollback, delivery sequence, terminal cleanup and cancellation of either READY member.
- **5 criteria.** Document the flag, cap, migration, rider endpoint, ETA calculation and lifecycle. Check OpenAPI coverage and the full regression suite including Phase 12. Run the original saturation and 300-order profiles with pairing off. Add an isolated pairing profile using 100 riders and 200 orders from one restaurant, verify 100 routes, 200 occupied slots and completed deliveries with ordered handoffs. Require no assignment, capacity, lifecycle, privacy or expiry violations. Report advisory timings separately. Preserve unpublished work and private files.

- **5 paired profile passed with two timing misses.** `docker compose config --quiet`, scoped Prettier, incremental tsc and `node --env-file=.env tests/database/verify.js --batching` passed 7/7 with OpenAPI assertions. `node --env-file=.env tests/database/verify.js --simulate batching` verified 100 routes, 200 concurrent slots, 200 assignments and 200 deliveries in 31.294 s, zero unexpected expiries or ordering, capacity and assignment errors and zero remaining routes. p95 in ms was 420.59 READY to first offer, 454.12 acceptance, 285.35 location (726 samples), 934.15 tracking (20 samples). Acceptance and location exceeded advisory targets.

- **5 regression passed.** `npm.cmd run check` exited 0 including lint, formatting, typecheck, migration check, build, 18 Jest tests, 29 Node tests (15 core, 5 support, 6 operations, 3 batching) and 62 integration checks. The VM Modules experimental warning persists. Includes original dispatch and recovery races, operations limits, metrics, SSE cleanup, mocked support and new route tests.
- **5 unpaired saturation passed.** `node --env-file=.env tests/database/verify.js --simulate saturation` verified 200/200 in 19.534 s, 200 peak slots, zero expiries, no delivery 500 or invariant failures. p95 ms in the same order was 588.09, 264.24, 247.88 and 649.28. Location exceeded 200 ms. For additional coverage repeat smoke and timeout on the final build, expecting one delivery each and exactly one expired offer only for timeout.

- **5 interrupted load attempt.** `node --env-file=.env tests/database/verify.js --simulate load` exited 1 after the computer slept mid-run. Windows System events (Kernel-Power 42 at 17:09:46 local and Power-Troubleshooter 1 at 17:12:09) overlapped the run. The command session temporarily lost contact. A read-only query of the isolated database found 285 orders, 271 delivered, and idle test connections. The next query found the database had already been removed. Verified zero remaining test databases. `tests/dispatch/worker.js` withWorker reported SIGTERM at the shutdown assertion instead of a clean exit. Its finally block can mask the initiating exception. No evidence of a delivery HTTP 500 here. Exclude these timings and repeat from scratch with unchanged settings.

- **5 load retry passed.** Same command and configuration. At 120 seconds 300 submitted, created and READY, 297 assigned and picked up, 287 confirmed delivered. All 300 confirmed in 125.390 seconds with 249 slot reuses, zero expiries, 300 assignments and no audit failures. All advisory p95 goals met at 244.87 ms to first offer, 87.28 ms acceptance, 115.74 ms location (2,608 samples), 307.88 ms tracking (30). `node --env-file=.env tests/database/verify.js --simulate smoke` passed 1/1 in 5.089 s without expiry. Normalized the changed SQL test file to the repository LF convention, checked content equality after line ending conversion and verified the 19 foreign-key expectation with `git diff`.

- **5 timeout passed.** `node --env-file=.env tests/database/verify.js --simulate timeout` verified one expired offer, HTTP 409 on late acceptance, reassignment to a different rider and 1/1 delivered in 35.147 s.

### Phase 13 integration and regression gate

- All five tasks passed the local correctness gate. The default remains independent delivery. Migration 0003 is required even with new pairing disabled. See [two-order routes](README.md#two-order-routes), [database design](docs/database-design.md) and the verification log above. Only disposable databases were migrated. `docker compose config --quiet` and `git diff --check` passed. Final catalog query found zero test databases. Only the local Compose db service was running.
- With batching on, 100 pairs completed in order. With batching off, the original profiles passed after one interrupted load attempt. Peak-load acceptance and location latency merit further measurement. The 300-order retry met all p95 goals. These are single-machine measurements. The old delivery 500 remains unexplained. No speculative pool or timeout changes. If it recurs, capture the first sanitized API error and database error code before teardown.
- The worktree combines unpublished Phases 12 and 13 on ddd915b. Local manifest and private-marker checks passed for 37 project paths, including all 18 from Phase 12. No staging, publication, hosted CI, remote model calls, deployment, normal database migration or Phase 14 work. These are outside this local gate. Await owner approval.

### Phases 12 and 13 publication

The owner approved the 37 combined paths. Before committing, compare the manifest with the staged files, exclude private notes and credentials, check whitespace and rerun operations and batching tests. Before pushing, verify the commit tree and parent against the reviewed index and remote main. Verify the remote SHA and the matching push workflow, including the test results and database cleanup. Hold Phase 14 for separate approval.

- `git status -sb -uall`, `git rev-parse HEAD`, `git ls-remote origin refs/heads/main`, `gh api`, `git check-ignore` and `git diff --check` confirmed the existing public main at ddd915b, an empty initial index, ignored local files and clean whitespace. `node --test tests/operations/*.check.js tests/batching/*.check.js` passed 9/9 with none skipped. Full local regression and simulator evidence is recorded above. The push workflow runs `npm run check` on Ubuntu.

- Verified all 37 staged files against the approved paths and public content. The private tail stayed on disk. The local secret scan, `git diff --cached --check` and `git show --check` passed. Committed [464f6ee](https://github.com/rahulpoddar798/TomatoLive/commit/464f6eedf683d298824ba99dea517ba7d27b1ed3) after confirming the tree. Verified parent ddd915b and unchanged remote before `git push origin` to main. Both `git ls-remote` and `gh api` confirmed the new SHA, with GitHub reporting the expected tree and all 37 paths.

- `gh run watch 51331498053 --exit-status`, `gh run view` and the hosted log confirmed [Foundation checks](https://github.com/rahulpoddar798/TomatoLive/actions/runs/51331498053) succeeded on the exact main push. All 12 steps passed including PostGIS startup, `npm run check` and database cleanup. All 109 checks passed (18 Jest, 29 Node, 62 integration). The experimental VM Modules warning persists. Load profiles were verified locally earlier and are outside this workflow. No deployment or Phase 14 work.

## Phase 14 • Surge-aware assignment

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Baseline | Confirm Phase 13 HEAD and local exclusions. Build and rerun dispatch on an isolated database. Identify where the worker and API check eligibility, retries and capacity. |
| 2 | Policy | Record owner decisions before implementation. Check disabled defaults, invalid settings, pressure boundaries, maximum radius and retry bounds. |
| 3 | Dispatch and acceptance | Verify a repeatable shortage with the flag off and on, nearest eligible selection, persisted offer limits, freshness, rejection, expiry, capacity races and cooldown. Preserve recovery and normal dispatch. |
| 4 | Operations | Verify admin-only aggregate surge metrics, privacy, rollback behavior, documentation and the existing API contracts. |
| 5 | Regression gate | Compare identical workloads with the feature disabled and enabled, check integration with batching, run full regression and record timing, correctness, test database cleanup and gaps. Await approval before publishing or advancing. |

### Verification log

- Owner authorized local Phase 14 on 464f6ee. `git status -sb -uall`, `git rev-parse HEAD` and `git diff --check` confirmed the published base, local progress and untouched skill files. Reviewed queue claims, reservations, offer acceptance and metrics. Asked for the local demand threshold, radius, retry and outstanding offer policy. No implementation pending these decisions.

- **1 passed.** Node 22.20.0, npm 11.14.1 and `docker compose ps db` confirmed the local runtime, healthy PostGIS and a local-only database URL. `npm.cmd run build` succeeded. `npm.cmd run test:dispatch` passed 10/10 against an isolated database, including the actual 30-second deadline, 60-second cooldown, 2/4/8/15-second backoff, rejection, concurrency, rollback, capacity reuse and worker restart. The catalog showed zero remaining test databases. `git diff --check` passed. No failures. No full regression or load run at baseline, reserved for the phase gate.
- **2 policy pending.** Dispatcher.reserve and OffersService.answer currently check the same configured radius independently. The queue uses delaySeconds for both ordinary no-match retries and transaction failure recovery. Preserve failure recovery separately. Wait for the owner's choices on activation, expansion and retries before changing behavior.

- **2 criteria and decision.** The owner delegated both choices. Adopt the recommended worker-only, default-off policy. Always search the normal radius first. With no match, require at least three paid READY orders without a live offer in the normal pickup zone, strictly more than fresh free slots there. Use an 8,000 m maximum and 2/4/5 s no-match retries while pressure persists. Make the minimum, radius and retry cap configurable. Store the radius on each new offer through its deadline. Preserve existing eligibility, history, pricing, capacity and failure backoff. Test defaults, invalid settings, equality, opt-out, custom thresholds and retry bounds before connecting dispatch.

- **2 passed.** Scoped `prettier --write`, `tsc -p tsconfig.json --incremental --tsBuildInfoFile dist/phase14.tsbuildinfo` and `node --test tests/surge/*.check.js` passed 4/4 with no skips. The retry cap accepts 4–15 s and defaults to 5 s. Larger existing base radii still work with surge disabled.
- **3 criteria.** Migrate an isolated database and verify new and legacy offers. Require one snapshot for waiting orders and free slots near the pickup, including other local kitchens, excluding active offers, occupied slots, stale GPS and distant kitchens. Compare the same shortage off and on. Check saved limits after configuration or pressure changes, nearest local and expanded offers, retry scheduling and relaxation, rollback, expiry, rejection, freshness, cooldown, concurrency and no overbooking. Verify public payloads and unaffected dispatch recovery.

- **3 passed.** `drizzle-kit generate --name surge_dispatch` created migration 0004, snapshot and journal. `npm.cmd run db:check`, scoped Prettier, incremental tsc and `npm.cmd run test:surge` passed (4 policy and 7 PostGIS integration checks). Tested multiple kitchens, exact 5 km and 8 km boundaries, live capacity, rejection, expiry, stale GPS, retries, saved and legacy limits, rollback, parallel workers and concurrent acceptance with batching. On the same three-order shortage no offer was made with surge off, then a 6 km rider won with it on. `npm.cmd run test:dispatch` and `npm.cmd run test:recovery` passed all 10 and 7 checks respectively. An initial inspection used a non-existent eval service glob. Read the controller in the eval directory instead. No failed runtime tests.
- **4 criteria.** Keep the queue response intact. Return an admin-only 15-minute summary for expanded offers across workers. Verify authorization, zeros, exclusions, acceptance and expiry counts, rolled-back offers, age cutoff, aggregate-only response and OpenAPI example. Document shared metrics, migration order, settings and current limits. Check Compose and existing operations tests.

- **4 passed.** `docker compose config --quiet`, scoped Prettier, incremental tsc, `npm.cmd run test:operations` (6 unit and 7 integration), `npm.cmd run test:surge` (4 unit and 8 integration) and `git diff --check` passed. Verified admin auth, aggregate privacy, existing queue fields, 15-minute window, pending and expired handling before and after cleanup, acceptance, rollback and OpenAPI. Reviewed the README, worker settings and database design against implementation. No credentials or deployment changes.
- **5 criteria.** Add two local simulator profiles with identical demand and rider movement, 100 riders and 200 orders at 10 kitchens. Keep 20 riders in the normal radius and 80 outside it but within the default expanded radius. Compare enabled and disabled outcomes including time, p95 and expanded assignments. Verify both deliver 200 with no duplicate assignments, capacity violations or unexpected expiries, zero expanded offers when disabled and at least one when enabled. Rerun normal saturation and paced load, verify batching interaction, full check, cleanup, documentation and publication exclusions. Keep timing goals advisory.

- **5 first comparison.** Scoped Prettier, `node --test tests/simulator/*.check.js` (6/6) and `git diff --check` passed. Ran `node --env-file=.env tests/database/verify.js --simulate shortage`, then the same command with `surge`. Both delivered 200/200 with 100 riders, zero expiries and no overlap or lifecycle violations. Off used 40 peak slots and 0 expanded offers in 40.137 s. On used 61 peak slots and 31 expanded offers in 39.816 s. p95 milliseconds (READY to offer, acceptance, location, tracking) were 15405.82 / 386.95 / 218.36 / 297.54 off and 595.41 / 965.50 / 1054.07 / 1620.08 on. Off exceeded the first three goals. On exceeded the last three. The two-second offer goal assumes available capacity. The input pattern matches across profiles with randomized pickup positions. Repeat in reverse order to assess variance without changing code or settings.

- **5 repeat failed.** `node --env-file=.env tests/database/verify.js --simulate surge` returned HTTP 500 instead of 200 for GET rider offers in scripts/simulator/run.js client (line 175) from riderLoop (line 81). This stopped the sequence before the reverse shortage baseline. Different operation from the Phase 11 delivery error. Investigate pool acquisition vs SQL exceptions and event loop delay with ephemeral process-only counters, without request data. Require clean uninstrumented reruns for correctness. No attribution to the previous failure without evidence.

- **5 diagnostics.** Repeated `--simulate surge` twice through `node --env-file=.env --input-type=module` with temporary pg.Pool.connect wait counters and sanitized exception categories. Both passed 200/200, 78 and 84 expanded offers, in 20.244 and 16.030 s. p95 ms in the same order were 432.95 / 269.69 / 194.80 / 369.99 and 439.80 / 246.35 / 177.97 / 366.77. No pool or API failures. Peak waiters 55 and 50 with maximum acquisition times 298 and 185 ms. Initial event-loop max 9076 ms included setup and synchronous migration. Resetting at first pool acquisition gave 42 ms maximum in the second run. No reproduction or failure trace to identify the original cause. No exception handling or pool changes.

- **5 reverse comparison passed.** Uninstrumented `node --env-file=.env tests/database/verify.js --simulate surge` then `--simulate shortage` delivered 200/200 each with no violations or expiries. Surge used 78 expanded offers, 85 peak slots and 92 reuses in 25.059 s. Its p95 ms were 534.86 / 249.96 / 170.23 / 321.01, all on target. Off used 0 expanded offers, 40 peak slots and 160 reuses in 40.991 s with p95 ms of 15577.97 / 259.91 / 136.78 / 190.82. The first-offer goal was exceeded during local capacity exhaustion. Both pairs show a reduction in p95 to first offer. Other latency and wall-clock effects varied.

- **5 full regression passed.** `npm.cmd run check` exited 0. Lint, formatting, typecheck, Drizzle metadata, build, all 18 Jest tests, 33 Node tests (15 core, 5 support, 6 operations, 3 batching and 4 surge) and 70 integration checks passed, 121 total. Node reported the existing experimental VM Modules warning. Only mocked support ran. The initial 20-path manifest and private-marker checks passed, with an empty index.

- **5 baseline fleet profiles passed.** Ran `node --env-file=.env tests/database/verify.js --simulate saturation` then `--simulate load` with surge off. Saturation reserved all 200 slots and delivered 200/200 in 15.944 s, p95 ms 376.68 / 162.41 / 119.70 / 279.75. The paced run submitted, created and readied 300 orders by 120 seconds. 298 assigned and picked up, 288 confirmed. All 300 confirmed by 125.184 s with 242 slot reuses. p95 ms 227.23 / 46.51 / 30.12 / 22.56. Both met all advisory targets with zero expiries and no invariant failures. Verify the modified simulator's remaining profiles with one ordinary delivery, one late 409 followed by reassignment and one delivery, and 100 pairs with 200 deliveries.

- **5 simulator compatibility passed.** Ran `node --env-file=.env tests/database/verify.js --simulate smoke`, then `--simulate timeout` and `--simulate batching`. Smoke 1/1 in 5.543 s. Timeout 1/1 in 35.571 s with one expiry, late 409 and reassignment. Batching 200/200 across 100 routes in 31.009 s, 200 peak slots, no remaining pairs and p95 ms 216.29 / 44.78 / 78.57 / 592.10. No p95 misses in these three profiles.

### Phase 14 integration and regression gate

- Implemented all five tasks locally. See [surge-aware assignment](README.md#surge-aware-assignment), [metrics](README.md#operational-metrics) and [database design](docs/database-design.md). The migration, worker policy, saved offer radius, acceptance, aggregate metrics, tests and simulator are ready for review. The flag defaults to off. Migrate through 0004 before using this version, even with surge disabled.
- All 121 regression checks passed. All seven simulator profiles passed on their final runs. One earlier extra surge run failed with HTTP 500 on offer polling. Two instrumented and one uninstrumented rerun did not reproduce the error. No evidence links it to Phase 11's delivery error. Keep both incidents open. Measurements are local, use synthetic motion and include timing variance. For the next occurrence capture the first sanitized exception category, pool acquisition time and SQLSTATE before teardown.
- `docker compose config --quiet`, `git diff --check`, 20-path manifest and public-content scans passed. The final catalog query found zero temporary databases. Only the local Compose database was running. No normal database migration, live AI calls, external actions, hosted CI or deployment. Await owner review of the outstanding reliability risk and explicit approval before publication or Phase 15.

### Phase 14 publication

The owner approved the 20 project files with the intermittent HTTP 500 documented. Before committing, rerun the surge checks, verify the staged paths and content, confirm the issue remains in the README and public progress log, and exclude private notes and credentials. Before pushing, verify the parent, tree and remote main. After pushing, confirm the hosted SHA and file list, then check the exact push workflow, test counts and database cleanup. Phase 15 requires separate approval.

- `git status -sb -uall`, `git rev-parse HEAD`, `git ls-remote`, `gh api`, `git check-ignore` and `git diff --check` confirmed the existing public repository, matching main at 464f6ee, empty initial index and ignored private files. The manifest and public-content scan passed for all 20 paths. `npm.cmd run build` and `npm.cmd run test:surge` passed 4 policy and 8 integration checks with zero test databases remaining. The local load results and unresolved HTTP 500 are recorded above. The load profiles were not repeated for publication.

- Staged only the manifest paths. Compared the staged files byte for byte with the approved public content after LF normalization. Verified the HTTP 500 notes in both the README and progress log. The private notes stayed on disk. Secret and private-marker scans, `git diff --cached --check` and `git show --check` passed. Verified the reviewed tree and parent 464f6ee, then pushed [9a92b16](https://github.com/rahulpoddar798/TomatoLive/commit/9a92b167bdf97d2defa34f9c679cb0b8b85c3271) to main. `git ls-remote` and `gh api` verified the hosted SHA, tree and exact 20 paths. The initial `gh run list` was empty immediately after the push. Rechecking found the matching workflow in progress.

- `gh run watch 51338333622 --exit-status`, `gh run view` and the hosted logs verified [Foundation checks](https://github.com/rahulpoddar798/TomatoLive/actions/runs/51338333622) on the exact main push. All 12 steps passed, including database startup, `npm run check` and cleanup. All 121 checks passed (18 Jest, 33 Node, 70 integration). The existing Node VM Modules experimental warning persists. CI excludes the fleet simulations. The offer-polling HTTP 500 remains open. Phase 15 is on hold.

## Phase 15 • Deployment

### Acceptance checklist

| # | Task | Evidence required before advancing |
| --- | --- | --- |
| 1 | Local readiness | Verify published base, private exclusions, runtime and CI entry points. Rehearse the current production build locally against disposable PostGIS. Verify migrations twice, readiness, OpenAPI, authenticated actor lifecycle, signed test payment, worker recovery, SSE and cleanup without changing the normal database or local secrets. |
| 2 | Hosting decision | Confirm budget, region, duration, always-on API and worker, direct database sessions, PostGIS support, streaming HTTPS, recovery and provider constraints. Obtain approval for the platform, costs and external actions. |
| 3 | Release preparation | Verify provider configuration, migration order, managed secrets, explicit evaluation-only settings and feature flags, rollback and CI release procedure. Check local regression and separate approval for publishing any changes. |
| 4 | Hosted rollout | With explicit approval, provision the isolated evaluation environment, verify direct database connectivity, migrate before service startup, check health, worker availability, HTTPS and docs. |
| 5 | Live verification and handoff | Verify public contracts, evaluation actors, signed payment, dispatch, tracking and support, restart recovery, approved simulator traffic and teardown plan. Report gaps and wait before Phase 16. |

### Verification log

- Owner authorized Phase 15 preparation from 9a92b16. `git status -sb -uall`, `git rev-parse HEAD`, `git diff --check`, `git ls-files` for local exclusions, `docker compose config --quiet` and `docker compose ps -a` passed. Reviewed Dockerfile, build context, migrations, health checks, worker, tracking listener and CI. Only the development database is running. The API binds the configured port, the worker has its own command and the database listener needs a persistent session. Readiness checks PostGIS but does not establish that migrations and dispatch work. The existing workflow runs tests only. Asked for hosting constraints and duration before selecting a platform.

- **1 rehearsal criteria.** The owner prefers an existing hosting account or server. Provider, region and availability are pending. The existing local image predates Phase 14. `docker build --pull=false --progress plain -t <temporary-tag> .` succeeded on 9a92b16. `docker image inspect` confirmed the node user and API command. Use this image for a repeatable test under a unique Compose project on the local engine. Require a private build context, simulated credentials, separate disposable volume, migration ledger stability, loopback ports, API and worker restarts with a paid READY job, real HTTP and SSE delivery, and complete project cleanup. No connection to the existing development database or external model.

- **1 first run failed.** Scoped Prettier, ESLint and `node --check tests/deployment/rehearsal.js` passed. `node tests/deployment/rehearsal.js <temporary-tag>` passed non-root operation, private file exclusions, repeat migrations, health and docs, synthetic actors, signed payment and queue persistence. The client incorrectly marked a bodyless offer acceptance as JSON, which yielded 400. Aligned the test's Content-Type handling with the simulator. No change to the API. Cleanup passed.
- **1 retry passed.** Reran the same command. All four checks passed including the original JWT, one offer after PostgreSQL, API and worker restarts, rider acceptance, SSE movement, updated ETA, delivery and terminal privacy. Verified cleanup of test containers, network and volume. The original development stack still has only its database running. No live model calls, public traffic or hosted tests. The full regression suite remains for the release gate.

- **1 passed.** Rechecked formatting and ESLint on the corrected test, README formatting and `git diff --check`. All passed. See [local deployment rehearsal](README.md#local-deployment-rehearsal). No resources were created on a hosting provider.
- **2 criteria and decision.** The owner authorized a read-only Railway plan and credit check with zero spending. Verify eligibility, credit balance and project capacity in the dashboard before committing to a platform. Duration flexible. Reviewed the [Railway free plan](https://docs.railway.com/pricing/free-plan), [network limits](https://docs.railway.com/networking/public-networking/specs-and-limits), [PostGIS template](https://railway.com/deploy/postgis-postgres), [Render](https://render.com/docs/free) and [AWS free account](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier.html). A polling worker consumes allowance. A free environment may stop at exhaustion and streaming clients must reconnect for long sessions. No provider resources, GitHub connection, billing, deployment or publication authorized.

- **2 blocked on account verification.** The browser and Windows control tools failed during initialization with a missing kernel asset path, including retry and reset. No browser page or account details were read. No resources, connections, charges or settings changed. The public plan description cannot confirm the account's current credits. Await a redacted dashboard summary or restored browser access before proceeding. Hosted verification and the release regression gate have not run.

- **2 account access retry.** At the owner’s request, retried the read-only Railway check with a $0 limit. Both browser and computer-use sessions again failed to initialize after reset (OS error 3 while writing kernel assets). Workspace and temporary directories exist. No Railway CLI was available on PATH. The dashboard was not reached. Plan, balance and project availability remain unverified. No account actions, spending or deployment. Await a fresh desktop session or redacted account summary.

- **2 follow-up retry.** Both browser and Windows control failed again before initialization, including reset, with OS error 3. No Railway CLI was found on PATH or in common local installation locations. The plugin directory listed a Railway integration with billing, usage and project reads. Suggested it for owner review. No account was connected or accessed, no charges or resources were created and no hosted tests ran. Await a connection or redacted dashboard details for the read-only eligibility check.

- **2 read-only check reached Railway.** The connected plugin returned workspace, project inventory, registration and billing data. Compared the three-service design with [Railway resource limits](https://docs.railway.com/pricing/plans#default-plan-resources). Local `docker image inspect` reported approximately 570 MB for the release image and 887 MB for PostGIS, each below the 4 GB image limit. Billing does not establish the exact trial expiry or network restrictions. Direct documentation fetches returned page suggestions, so checked the official [trial terms](https://docs.railway.com/pricing/free-plan#trial) and documentation search. Await dashboard confirmation before rollout. No services were created or changed. No hosted or application tests ran for this account-only check.

- **2 local target approved.** The owner confirmed Railway trial expiry and chose Render Free for local preparation only. The authorized read-only Render inventory showed an existing Free service sharing hours and no Postgres database. Billing, remaining allowance and guaranteed zero overages are unverified. Checked the [Free limits](https://render.com/docs/free), [compute plans](https://render.com/docs/compute-plans), [private network](https://render.com/docs/private-network), PostGIS support and [deploy lifecycle](https://render.com/docs/deploys). Use a single Free web service with separate API and worker processes and direct same-region Free Postgres 17 for a temporary evaluation. Both processes sleep after inactivity. Database expires after 30 days. Continuous dispatch, public HTTPS/SSE, capacity and uptime cannot be verified locally. Singapore is provisional. No spend, hosting actions, publication or Phase 16 approved. Recheck zero-cost safeguards and obtain approval before any rollout.

- **3a criteria.** Preserve the separate API and worker commands. Add an opt-in container entry point that runs locked migrations first, waits for worker readiness, limits worker credentials, handles startup failure, exits on loss of either service and forwards shutdown with a deadline. Verify compilation, static checks and lifecycle tests before writing the Blueprint.

- **3a passed.** `node_modules\.bin\tsc.cmd -p tsconfig.json --incremental --tsBuildInfoFile dist/phase15.tsbuildinfo` passed twice. Scoped Prettier and ESLint passed. `node --test tests/deployment/supervisor.check.js` passed 3/3 including negative cases with intentional failure messages. The default Docker CMD and standalone Compose services are unchanged. Real process shutdown and recovery remain for the container rehearsal.

- **3b criteria.** Prepare a dedicated evaluation Blueprint with one Free Docker web service, one Free PostgreSQL 17 database in the same region, private database access, manual releases, existing readiness probe, no literal credentials and explicit evaluation flags. Validate against the current Render JSON Schema and add local policy checks to the existing CI command. Do not submit configuration to a provider.

- **3b passed locally.** Read the [Blueprint specification](https://render.com/docs/blueprint-spec) and platform docs. Used `curl.exe -fsSL https://render.com/schema/render.yaml.json` piped to local Node with js-yaml and Ajv 2020 (structural checks, formats disabled) twice, both passed. Render CLI unavailable. No remote validation, sync, secrets or provider changes. Dashboard prompts are required for the webhook and a 64-character hex JWT secret because generated values are base64. The evaluation-only configuration enables the actor hook and keeps batching and surge opt-in. No Gemini key is provisioned. Declared the already locked js-yaml version for tests. Scoped Prettier and ESLint passed. `node --test tests/deployment/*.check.js` passed 4/4. Two guessed source paths were absent during inspection. `git grep` located the actual settings in src/app.ts and src/support/gemini.ts.

- **3c criteria.** Rebuild the production Docker image. Rehearse the Blueprint command on port 10000 with a fresh isolated PostGIS database and synthetic credentials. Require a safe failure on a broken connection, migration before HTTP, shutdown on worker loss, stable migration ledger across restart, preserved paid work, one offer, SSE movement and ETA, delivery and cleanup. Recheck the standalone path. Document release, verification, rollback, expiry, budget and operational limits. Require the full offline regression, change review and private-file checks before asking for publication.

- **3c shutdown finding.** `docker build --pull=false --progress plain -t <temporary-tag> .`, scoped Prettier, `node --check tests/deployment/rehearsal.js`, ESLint and `docker compose config --quiet` passed. The first `node tests/deployment/rehearsal.js <temporary-tag> --render` rejected an invalid database connection safely. With 0.1 CPU per container and 512/256 MiB limits, the API became healthy. During the shutdown test `docker top` showed a remaining worker after its stopped log and `docker events` showed 21 s between SIGTERM and exit 0. That reaches the supervisor's forced-stop deadline. The clean shutdown criterion failed despite exit 0.
- **3c correction criteria.** Check whether an open child IPC channel keeps the worker alive. Release the channel after cleanup if confirmed. Ensure forced shutdown is counted as failure, exercise that deadline in tests and require the actual container to stop normally before it. Repeat the combined rehearsal with the corrected build and verify both startup modes.

- **3c diagnostics.** A local Node fork probe reproduced a child remaining active with a disconnect listener and exiting 0 with an explicit disconnect. Added worker cleanup and made forced shutdown fail. The first timer test ran against stale dist output (3/4 passed, forced exit status missing). After incremental tsc, `node --test tests/deployment/*.check.js` passed 5/5 including deadlines, with Node's MockTimers warning.
- **3c recovery finding.** The first capped rehearsal passed repeat migration, health, docs, actor creation, payment, queue persistence and nonzero exit on worker loss. After restart, offer polling returned no active offer by the test deadline. SSE and delivery did not run. Cleanup passed. The original sequence allowed the worker to offer during HTTP startup. Docker timestamps showed more than 30 seconds between worker startup and HTTP availability, enough to consume an offer window. The original offer history was not captured, so the exact cause is unconfirmed.
- **3c recovery criteria.** Gate queue consumption in combined mode on the HTTP listening signal, while preserving the worker readiness check before HTTP and independent startup elsewhere. Test handshake and deadlines, assert exactly one accepted offer with no expired predecessor after recovery and verify grounded support with no provider credential. Keep production offer deadlines and the test polling limit unchanged.

- **3c correction in test.** Rebuilt with the HTTP listening handshake. Incremental tsc, `node --test tests/deployment/*.check.js` (5/5), scoped ESLint, Prettier, `node --check tests/deployment/rehearsal.js` and the Docker rebuild passed. `docker image inspect` verified amd64 and the original node user and default API command. In the capped retry the first API startup took over 100 seconds while the local regression was running. The combined container now shuts down cleanly in 1,362 ms including Compose overhead. Confirmed exit code 0 in Docker events. This is a local stress observation, not a measurement of hosted startup.

- **3c regression passed.** Confirmed the local database address before `npm.cmd run check`. Exit 0, 126 checks (18 Jest, 38 Node including five deployment checks, 70 integration). No Node tests skipped. VM Modules and MockTimers experimental warnings. Static checks, build and migration consistency passed. Read-only `docker compose exec -T db psql` found zero remaining tomato_check databases. `node tests/deployment/rehearsal.js <temporary-tag>` passed all five standalone groups including grounded fallback, exactly one accepted offer, delivery, tracking and cleanup.

- **3c combined retry passed.** `node tests/deployment/rehearsal.js <temporary-tag> --render` exited 0. All eight groups passed with PostgreSQL and the combined web service each capped at 0.1 CPU, memory 256 and 512 MiB respectively. The test verified an unreachable database fails safely, graceful shutdown, non-root execution, migration ledger stability, health and docs on port 10000, grounded fallback, actor JWTs, signed payment and a durable READY job. Killing the paused worker stopped the API with exit 1. After restarting the database and service, the original rider accepted exactly one offer with no expired predecessor. SSE movement, ETA, delivery, privacy and cleanup passed. This test restarts the container explicitly. Hosted routing and automatic restart remain unverified.
- **Local preparation checkpoint.** Reviewed [the release runbook](docs/render-free.md) and README. `git diff --check`, `docker compose config --quiet`, `docker compose ps -a`, Docker container, network and volume inventory, `git check-ignore`, `git ls-files` and a local Node scan over the 13 proposed public paths passed. No test resources remain apart from reusable local images and build cache. Development API and worker remain stopped, database running. No staged changes. No full fleet simulation rerun for this packaging change. Previous intermittent load-test HTTP 500s remain open. No hosted CI, account changes, remote validation, publication, deployment, live model calls, public HTTPS/SSE or load tests in this step. Phase 15 remains open. Require approval before publishing and separate authorization and confirmed zero-cost safeguards before provisioning or rollout.

### Phase 15 publication

- **Publication criteria.** The owner authorized the 13 reviewed project paths only. Check the public repository and main branch against parent 9a92b16. Verify the exact staged paths, LF-normalized contents, exclusions, credentials scan, whitespace and commit tree before a normal push. Preserve local notes. Verify remote main and the GitHub Actions push run for that commit, including test totals and database cleanup. Keep the $0 limit. No provisioning or deployment authorized.
