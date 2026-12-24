# Tomato Live evaluation guide

The temporary Railway deployment in Singapore uses `https://tomato-live-api-production.up.railway.app` as its base URL. Use synthetic orders and locations throughout.

1. Check [readiness](https://tomato-live-api-production.up.railway.app/health/ready) for HTTP 200. This checks PostgreSQL and PostGIS. [Liveness](https://tomato-live-api-production.up.railway.app/health/live) checks the API process alone.
2. Open [Swagger UI](https://tomato-live-api-production.up.railway.app/docs) or the [OpenAPI JSON](https://tomato-live-api-production.up.railway.app/docs-json), then [follow one order](#follow-one-order-over-http).
3. Review the [Singapore load test](#hosted-observations). For a reproducible run with a database audit, use the [local setup](../README.md#start-locally).

## Run the demonstration locally

From the repository root, with the local Compose database healthy and the generated `.env` in place, run the following commands one at a time. On Windows use `npm.cmd` if needed.

```sh
npm ci
npm run simulate -- smoke
npm run simulate -- timeout
npm run simulate -- saturation
npm run simulate -- load
npm run bench:location
npm run check
```

Each simulation starts a loopback API and a separate worker, creates an isolated database and removes it on exit. The database role needs permission to create databases and enable PostGIS. Keep the provider key empty. The [simulator reference](../README.md#dispatch-simulator) explains the final JSON report.

| Check      | What to look for                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| Smoke      | One paid order, one accepted assignment, changing ETA and a closed customer stream after delivery.             |
| Timeout    | One expiry, a rejected late acceptance and delivery by the next rider.                                         |
| Saturation | All 200 slots occupied before the first pickup. The audit checks reservation intervals as well as final state. |
| Load       | 300 arrivals in 120 seconds. Read `at_cutoff` separately from final delivery count and `drain_ms`.             |
| Location   | 600 requests, 100 riders, 100 latest rows.                                                                     |
| Regression | Static checks, migrations, unit tests and database integration tests, including contention and recovery.       |

## Follow one order over HTTP

Railway has [evaluation actors](../README.md#evaluation-actors) enabled. For a local walkthrough, enable them only on an isolated instance. Append the paths below to the base URL and send each actor's token in the Authorization bearer header. Keep tokens out of URLs.

1. Create a customer, restaurant and rider with `POST /api/eval/actors`. Send rider location pings near the restaurant every five seconds.
2. As the customer, [create an order](../README.md#orders) with a new `Idempotency-Key`. Repeat the same request. Both responses should be 201 with the same order ID and total.
3. Send a [signed test payment](../README.md#payments) using that ID and total. A repeated event returns 409. Payment leaves the order `PLACED`. The restaurant posts `ACCEPTED`, then `READY`, to the order status endpoint.
4. As the rider, poll `GET /api/riders/:id/offers`. Accept the matching offer within 30 seconds using `POST /api/riders/:id/offers/:offerId/accept` with no body. The order stays `READY` until pickup.
5. Open the [customer SSE stream](../README.md#live-tracking). Have the rider post `PICKED_UP`, then move toward the delivery point. Watch the coordinates and ETA change. Ask [support](../README.md#ai-support) both “Where is my order?” and “Why is it late?” Compare the responses with the current order. Check `source` for Gemini or fallback.
6. Post `DELIVERED` as the rider. Verify the customer's final GET, cleared tracking location and closed stream.

## Verify the bonus features

The Railway API runs with rate limits, surge dispatch and opt-in batching enabled. For the manual pairing example, use synthetic actors in a quiet area so the same rider receives both offers. Run the automated profiles against an isolated local database.

1. **Batching.** With `ENABLE_BATCHING=true` on the API, create one rider with capacity two, one restaurant and two customers nearby. Follow the payment and READY steps for two orders with the same delivery point. Accept the first offer normally and the second with `X-Allow-Batching: true` before either pickup. As the rider, read `GET /api/riders/:id/route`. Pick up both orders and follow `batch.delivery_order_ids`. An out-of-sequence delivery returns 409. Without opt-in, both offers can still be accepted and delivered independently.
2. **Surge.** Compare `npm run simulate -- shortage` with `npm run simulate -- surge`. Inspect `expanded_offers` and the first-offer percentile. The worker checks local supply first. With default settings, at least three waiting orders and fewer free slots than orders allow expansion from 5 to 8 km. The [surge integration suite](../tests/surge/verify.js) also verifies that expanded offers can form a pair with explicit opt-in.
3. **Rate limits.** Run `npm run build` and `npm run test:operations` locally. Check for 429 and the `Retry-After` header, recovery after refill and admin-only metrics. Avoid exhausting a shared public IP limit.

### Local combined checks

On 24 December 2026, both runs used 100 moving riders, rate limits, opt-in batching and surge enabled. Times are client p95 milliseconds except the first offer, which uses database timestamps.

| Command                               | Result                      | READY to first offer | Acceptance | Location |    SSE |
| ------------------------------------- | --------------------------- | -------------------: | ---------: | -------: | -----: |
| `npm run simulate -- batching --both` | 200 delivered on 100 routes |               305.49 |     242.30 |   199.94 | 467.18 |
| `npm run simulate -- load --both`     | 300 delivered independently |               226.78 |      64.17 |    29.54 |  94.24 |

The second run sent no batching header. A test-only constraint in its disposable database would fail any route insertion. At 120 seconds all 300 were READY, 298 had reached pickup and 291 were confirmed delivered. All 300 finished by 124.790 seconds. Both runs passed the reservation and deadline audits. Separate diagnostic saturation and shortage runs missed some latency targets, so timings vary with load.

## Walkthrough questions

### How do two workers avoid double assignment?

The restaurant's READY transaction also inserts a durable job. The [queue](../src/dispatch/queue.ts) claims due jobs with `FOR UPDATE SKIP LOCKED` and locks the order. The [dispatcher](../src/dispatch/dispatch.ts) locks an available rider slot and inserts the offer and its expiry job in the same transaction. A pending offer already consumes capacity.

Two [partial unique indexes](../src/database/schema.ts) enforce these limits. `one_active_order` allows one pending or accepted offer per order. `one_active_slot` allows one such offer per rider and slot number. A conflicting insert cannot create a second reservation. The [race tests](../tests/dispatch/verify.js) exercise competing workers and duplicate jobs.

### What happens if acceptance arrives late?

The [offer service](../src/dispatch/offers.service.ts) locks the order, offer and reserved slot and rechecks eligibility. It compares the database clock with the deadline after waiting for locks. At or after the deadline a still-pending offer expires, the slot is released and a new dispatch job commits before HTTP 409 is returned. A previously closed offer also returns 409. A delayed expiry worker cannot extend the acceptance window.

### How do location writes scale?

The [location service](../src/location/location.service.ts) upserts one current position per rider and timestamps it on the server. At five-second intervals, 100 riders generate about 20 writes per second. The [candidate query](../src/location/availability.ts) uses an indexed geography radius filter, checks the exact distance and excludes riders silent for at least 60 seconds. Tracking notifications carry order IDs. Authorized subscribers read the latest snapshot.

## Local results

Reviewed revision `e15e836` on Windows with Node 22.20.0 and Docker PostGIS. All four advisory p95 targets passed in these two uninstrumented runs. Times are milliseconds.

| 100 riders | Delivered | READY to first offer | Acceptance | Location | SSE propagation |
| ---------- | --------: | -------------------: | ---------: | -------: | --------------: |
| Saturation |   200/200 |               456.08 |     188.23 |   160.93 |          371.67 |
| Paced load |   300/300 |               216.91 |      35.68 |    18.67 |          156.46 |

Saturation filled all 200 slots and finished in 16.551 seconds. At the two-minute load cutoff, all 300 orders had reached READY, 299 had reached pickup and 291 deliveries were confirmed. The remaining nine finished in 4.836 seconds. The audit recorded 229 slot reuses and no overlapping reservations, duplicate assignments or late acceptances.

The simulator compresses travel time and samples one customer stream per ten orders. Its client shares a process with the API. The location-only benchmark recorded 600 pings in 29.972 seconds with zero errors, p95 of 24.92 ms and 100 current rows. These workloads do not establish sustained citywide throughput. [Earlier runs](../README.md#local-observations) included intermittent HTTP 500s on delivery and offer polling. Diagnostic repeats passed without identifying a cause.

## Hosted observations

### Singapore with all three bonus features enabled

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

The client first saw offers within 1,173.73 ms at p95, including network and polling time. Virginia had 299 matched samples because one offer was visible before the READY response arrived. The [local simulator](../README.md#dispatch-simulator) uses database timestamps to check the 2,000 ms offer creation target and audit historical reservation overlaps. The hosted test had no direct database access.

### Earlier Render checks

The earlier [Render configuration](render-free.md) ran the API and worker together. Both could sleep. A read-only readiness check returned 200 after 47.4 seconds, followed by successful liveness, Swagger and OpenAPI checks. All ten evaluator operations were present.

Render checks verified signed payment, replay rejection, live SSE updates and terminal privacy. One initial test stopped because the public proxy omitted a buffering header. Direct stream parsing verified subsequent deliveries. In the later restart and capacity checks, all 19 new orders were delivered. Two competing acceptance requests produced one 200 and one 409. Both authorized support questions returned grounded Gemini answers.

Rate limiting returned 429 and recovered after `Retry-After`. Clients behind a proxy can share an IP bucket.
