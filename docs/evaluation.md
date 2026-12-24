# Tomato Live evaluation guide

Use the [local setup](../README.md#start-locally) for a reproducible review. The hosted environment is temporary. Use synthetic orders and locations throughout.

## Run the demonstration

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

For a manual run, enable [evaluation actors](../README.md#evaluation-actors) only on an isolated instance. Use `/docs` for request shapes. Send each actor's token in the Authorization bearer header and keep it out of URLs.

1. Create a customer, restaurant and rider with `POST /api/eval/actors`. Send rider location pings near the restaurant every five seconds.
2. As the customer, [create an order](../README.md#orders) with a new `Idempotency-Key`. Repeat the same request. Both responses should be 201 with the same order ID and total.
3. Send a [signed test payment](../README.md#payments) using that ID and total. A repeated event returns 409. Payment leaves the order `PLACED`. The restaurant posts `ACCEPTED`, then `READY`, to the order status endpoint.
4. As the rider, poll `GET /api/riders/:id/offers`. Accept the matching offer within 30 seconds using `POST /api/riders/:id/offers/:offerId/accept` with no body. The order stays `READY` until pickup.
5. Open the [customer SSE stream](../README.md#live-tracking). Have the rider post `PICKED_UP`, then move toward the delivery point. Watch the coordinates and ETA change. Ask [support](../README.md#ai-support) both “Where is my order?” and “Why is it late?” Compare the responses with the current order. Check `source` for Gemini or fallback.
6. Post `DELIVERED` as the rider. Verify the customer's final GET, cleared tracking location and closed stream.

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

The temporary [Render configuration](render-free.md) runs the API and worker together. Both can sleep. Start with `GET /health/ready` and allow time for startup. The final read-only check returned 200 after 47.4 seconds, followed by successful liveness, Swagger and OpenAPI checks. All ten evaluator operations were present.

Earlier hosted checks on the same commit verified signed payment, replay rejection, live SSE updates and terminal privacy. One initial test stopped because the public proxy omitted a buffering header. Direct stream parsing verified subsequent deliveries. In the later restart and capacity checks, all 19 new orders were delivered. Two competing acceptance requests produced one 200 and one 409. Both authorized support questions returned grounded Gemini answers.

Rate limiting returned 429 and recovered after `Retry-After`. Clients behind a proxy can share an IP bucket. Batching and surge are disabled in the hosted baseline. The full 300-order run was local. Free Postgres expires, and the worker pauses during idle sleep. Confirm availability before an evaluation.
