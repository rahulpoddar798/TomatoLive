# Dispatch benchmarks

[Local setup](../README.md#start-locally) · [Test suites](development.md#test-suites) · [Hosted results](#hosted-observations)

The simulator compresses travel time. Local runs check reservation history directly in PostgreSQL. Hosted runs measure what an HTTP client observes, including network and polling delays. Neither measures sustained citywide throughput.

## Dispatch simulator

Run these commands from the repository root after local setup with the Compose database healthy. Use a loopback `DATABASE_URL` without query parameters and a role allowed to create databases and install PostGIS. Run one profile at a time. Each command builds the project and uses a new temporary database that is dropped on exit through the verifier's cleanup path.

| Command                          | Workload                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run simulate -- smoke`      | One paid order, two riders, movement and a customer stream. This is the default.                                                           |
| `npm run simulate -- timeout`    | Ignore the first offer for 30 seconds. Require a 409 on late acceptance and delivery by another rider.                                     |
| `npm run bench:location`         | [Location only](#reproduce-the-location-benchmark), 100 riders and 600 authenticated pings.                                                |
| `npm run simulate -- saturation` | 100 moving riders, 200 orders, ten concurrent producers. Hold pickups until all 200 slots are reserved and accepted.                       |
| `npm run simulate -- batching`   | 100 moving riders, 200 nearby deliveries from one kitchen. Verify 100 rider routes, ordered deliveries and route cleanup.                  |
| `npm run simulate -- shortage`   | 200 orders and 100 moving riders. Only 20 are within 5 km. Surge off.                                                                      |
| `npm run simulate -- surge`      | Same workload with surge on. Check expanded offers, saved radii and rider eligibility.                                                     |
| `npm run simulate -- load`       | 100 moving riders, 300 order starts scheduled 400 ms apart. Report confirmations at 120 seconds and allow up to 60 more seconds to finish. |

The order profiles use a loopback API on an ephemeral port, temporary JWT and webhook secrets, synthetic accounts and a separate dispatch worker. The simulator enables `ENABLE_EVAL` only for its own process. The simulator uses HTTP for all domain writes. It creates orders with distinct idempotency keys, signs mock payments, submits restaurant transitions, polls for offers and performs rider acceptance, pickup and delivery. Each customer verifies the final order. No model calls are needed.

Only the batching simulator profile sends the opt-in header. It schedules order starts 120 ms apart for one restaurant. Saturation and load use ten restaurants. All three use one customer per order and capacity two. They stagger five-second pings over a five-second warmup. Riders with capacity poll once per second. Movement follows a synthetic path near the restaurants. Delivery follows the next ping after pickup, so travel time is compressed. Every tenth order starting with the first has an SSE subscriber. It checks assignment, pickup, changed coordinates and ETA, then terminal privacy and stream closure.

To enable both batching and surge in the disposable environment, run `npm run simulate -- batching --both` or `npm run simulate -- load --both`. The latter uses ordinary clients and fails on any attempted route insertion.

Read the final JSON line. A nonzero exit indicates failure. The audit checks payments and status history, exactly one completed assignment per order, deadlines and overlapping order or slot reservations, including time spent pending. `reused_slots` counts reservations that used a previously occupied slot. `elapsed_ms` ends at the last customer confirmation and excludes setup, warmup and cleanup. The load profile counts submissions and observed HTTP responses before 120 seconds in `at_cutoff`. `drain_ms` measures the additional time needed to confirm all deliveries.

Latency summaries use nearest-rank percentiles in milliseconds. READY to first offer uses PostgreSQL event and offer times. Acceptance and location include HTTP response parsing. Tracking measures from ping submission to reading the corresponding SSE snapshot. Location includes warmup requests. Advisory p95 goals are under 2,000 ms for the first offer when capacity is free, 300 ms for acceptance, 200 ms for location and 1,000 ms for tracking. `p95_misses` names missed goals. Any unexpected HTTP result, missed arrival window, failed lifecycle or invariant violation fails the run. `npm run check` includes the simulator audit and timing unit tests. Run the profiles separately for performance evidence.

For a shortage comparison, run `shortage` and `surge` separately. Both use 10 restaurants, 200 order starts from ten producers, 20 nearby riders and 80 moving roughly 6–7.6 km from the restaurants. Each rider has two slots. Both profiles pin the default surge thresholds, disable batching and report `expanded_offers`. Compare READY-to-offer latency, slot reuse and time to delivery. Each run has independent randomized pickup locations within 500 m of the center. Of these two profiles, only `surge` enables expansion. The simulated travel time is compressed. These tests measure dispatch and API behavior. Real delivery times will vary.

### Reproduce the location benchmark

With local Compose PostGIS running and host dependencies installed, run `npm run bench:location`. It creates a temporary database, runs the API on an ephemeral loopback port with `ENABLE_EVAL=true` for that process, then removes the database. It needs the same database privileges as the integration suite.

The test staggers 100 riders over five seconds for six rounds. It reports HTTP latency including authentication and database writes, errors, elapsed time and the final row count. A local Windows run with Docker PostGIS completed 600 requests in 29.959 seconds with zero errors and 100 latest rows. Median latency was 7.62 ms, p95 was 12.74 ms and p99 was 133.91 ms. The local p95 target is under 200 ms. This test excludes production network latency and simultaneous dispatch traffic.

## Local results

### Local combined checks

On 24 December 2026, both runs used 100 moving riders, rate limits, opt-in batching and surge enabled. Times are client p95 milliseconds except the first offer, which uses database timestamps.

| Command                               | Result                      | READY to first offer | Acceptance | Location |    SSE |
| ------------------------------------- | --------------------------- | -------------------: | ---------: | -------: | -----: |
| `npm run simulate -- batching --both` | 200 delivered on 100 routes |               305.49 |     242.30 |   199.94 | 467.18 |
| `npm run simulate -- load --both`     | 300 delivered independently |               226.78 |      64.17 |    29.54 |  94.24 |

The second run sent no batching header. A test-only constraint in its disposable database would fail any route insertion. At 120 seconds all 300 were READY, 298 had reached pickup and 291 were confirmed delivered. All 300 finished by 124.790 seconds. Both runs passed the reservation and deadline audits. Separate diagnostic saturation and shortage runs missed some latency targets, so timings vary with load.

### Baseline

These two runs used revision `e15e836` on Windows with Node 22.20.0 and Docker PostGIS. Both met all four advisory p95 targets without instrumentation. Times are milliseconds.

| 100 riders | Delivered | READY to first offer | Acceptance | Location | SSE propagation |
| ---------- | --------: | -------------------: | ---------: | -------: | --------------: |
| Saturation |   200/200 |               456.08 |     188.23 |   160.93 |          371.67 |
| Paced load |   300/300 |               216.91 |      35.68 |    18.67 |          156.46 |

Saturation filled all 200 slots and finished in 16.551 seconds. At the two-minute load cutoff, all 300 orders had reached READY, 299 had reached pickup and 291 deliveries were confirmed. The remaining nine finished in 4.836 seconds. The audit recorded 229 slot reuses and no overlapping reservations, duplicate assignments or late acceptances.

The simulator compresses travel time and samples one customer stream per ten orders. Its client shares a process with the API. The location-only benchmark recorded 600 pings in 29.972 seconds with zero errors, p95 of 24.92 ms and 100 current rows. These workloads do not establish sustained citywide throughput. [Earlier runs](#local-observations) included intermittent HTTP 500s on delivery and offer polling. Diagnostic repeats passed without identifying a cause.

### Local observations

In two local shortage comparisons, p95 READY-to-offer time was 15.41–15.58 s with expansion disabled and 0.53–0.60 s with it enabled. Each completed profile delivered all 200 orders. One additional surge attempt failed with HTTP 500 during offer polling. Two diagnostic reruns passed without a conclusive cause. Acceptance, location and tracking latency varied across runs.

On Windows with Docker PostGIS, the paced run submitted and readied 300 orders by 120 seconds. Customers had confirmed 288 deliveries. All 300 completed after another 5.136 seconds with 219 slot reuses and no assignment violations. The p95 values were 277.13 ms to first offer, 283.75 ms for acceptance, 218.18 ms for location and 123.30 ms for 30 tracking samples. Location exceeded its target.

During saturation, one run returned HTTP 500 on delivery. Two instrumented reruns each verified 200 simultaneous reservations and 200 completed deliveries, with acceptance and location above their p95 targets. The next uninstrumented run delivered 200/200 in 18.557 seconds. Location p95 was 204.09 ms and the other three timings met their targets. The cause of the earlier error remains open. These measurements include a local client sharing a Node process with the API.

## Hosted observations

### Singapore with rate limits, batching and surge

On 24 December 2026, Railway ran `af9a8db` in Singapore. A targeted check used 3 riders, 7 orders and 74 HTTP requests. All 7 orders were delivered.

- Two ordinary acceptances produced no route. The rider delivered the orders in reverse order.
- An opt-in on the second acceptance formed one route. The API returned the two expected 409s for delivery before both pickups and delivery to the wrong stop. Both deliveries then succeeded in sequence and the route cleared.
- With three waiting orders and no local supply, a rider more than 6 km from pickup received and accepted an offer beyond the default 5 km radius.

The subsequent load test used ordinary acceptances without the batching header. It exercised 100 moving riders with capacity two, 10 restaurants and 300 customers. All **17,501 requests** succeeded, including 300 signed payments, 300 acceptances and 2,612 location updates. The client observed one acceptance per order and at most two held orders per rider. All 30 sampled customer streams showed movement, an ETA update and location cleanup at delivery.

| Elapsed time    | Created | Reached READY | Assigned | Picked up | Customer-confirmed deliveries |
| --------------- | ------: | ------------: | -------: | --------: | ----------------------------: |
| 120 seconds     |     300 |           299 |      297 |       297 |                           285 |
| 125.555 seconds |     300 |           300 |      300 |       300 |                           300 |

The final 15 deliveries took another 5.555 seconds. Client p95 was **1,054.59 ms** from READY response to first poll showing the offer, **174.81 ms** for acceptance, **130.99 ms** for location updates and **125.39 ms** from a ping to the matching SSE snapshot. Offer observation includes polling and network delay. Only the local tests audited historical reservations directly in PostgreSQL.

### Earlier Railway Singapore baseline

On 24 December 2026, Railway ran revision `db374d7` in Singapore with one API instance and one private PostgreSQL database with PostGIS. The API service ran dispatch in a separate worker process. Rate limits were active. Batching and surge were disabled.

The HTTPS client submitted 300 orders over 120 seconds for 300 customers and 10 restaurants. It simulated 100 moving riders with two slots each, five-second location updates and one-second offer polling when capacity was available. Travel time was compressed. The client allowed up to 60 additional seconds for deliveries.

| Elapsed time    | Created | Reached READY | Assigned | Picked up | Customer-confirmed deliveries |
| --------------- | ------: | ------------: | -------: | --------: | ----------------------------: |
| 120 seconds     |     300 |           299 |      297 |       297 |                           285 |
| 125.404 seconds |     300 |           300 |      300 |       300 |                           300 |

Customers confirmed the final 15 deliveries in the next 5.404 seconds. All **17,500 HTTP requests** succeeded, including 300 signed payment webhooks, 300 offer acceptances and 2,609 location updates. The client observed one acceptance per order and no rider holding more than two orders. All 30 sampled SSE streams showed movement and an updated ETA, cleared the location on delivery and closed.

### Earlier client latency by Railway region

The same HTTPS client ran the paced workload once in each region. Times are p95 in milliseconds. The last column shows the reduction relative to Virginia.

| Measurement                                    | Singapore samples | Virginia | Singapore | Reduction |
| ---------------------------------------------- | ----------------: | -------: | --------: | --------: |
| READY response to first poll showing the offer |               300 | 1,659.08 |  1,173.73 |     29.3% |
| Offer acceptance                               |               300 |   381.73 |    156.44 |     59.0% |
| Location update                                |             2,609 |   395.04 |    132.91 |     66.4% |
| Location update to matching SSE snapshot       |                30 |   507.47 |    137.36 |     72.9% |

Singapore met the advisory p95 goals for acceptance (under 300 ms), location updates (under 200 ms) and SSE propagation (under 1,000 ms).

The client first saw offers within 1,173.73 ms at p95, including network and polling time. Virginia had 299 matched samples because one offer was visible before the READY response arrived. The [local simulator](#dispatch-simulator) uses database timestamps to check the 2,000 ms offer creation target and audit historical reservation overlaps. The hosted test had no direct database access.

### Earlier Render checks

The earlier [Render configuration](render-free.md) ran the API and worker together. Both could sleep. A read-only readiness check returned 200 after 47.4 seconds, followed by successful liveness, Swagger and OpenAPI checks. The OpenAPI document included all ten operations checked in that run.

Render checks verified signed payment, replay rejection, live SSE updates and terminal privacy. One initial test stopped because the public proxy omitted a buffering header. Direct stream parsing verified subsequent deliveries. In the later restart and capacity checks, all 19 new orders were delivered. Two competing acceptance requests produced one 200 and one 409. Both authorized support questions returned grounded Gemini answers.

Rate limiting returned 429 and recovered after `Retry-After`. Clients behind a proxy can share an IP bucket.
