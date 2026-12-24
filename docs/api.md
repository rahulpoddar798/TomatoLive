# HTTP API

[Setup](../README.md#start-locally) · [Configuration](development.md#settings) · [OpenAPI](https://tomato-live-api-production.up.railway.app/docs-json)

Use the API origin as the base URL. Send JSON request bodies with `Content-Type: application/json`. For protected endpoints, send `Authorization: Bearer <token>`. Each response includes `X-Request-Id`. Errors return `error.code`, `error.message` and `error.request_id`.

[Authentication](#accounts-and-authentication) · [Orders](#orders) · [Payments](#payments) · [Dispatch](#dispatch) · [Location](#rider-location) · [Tracking](#live-tracking) · [Support](#ai-support) · [Rate limits](#rate-limits) · [Metrics](#operational-metrics)

## Accounts and authentication

After [local setup](../README.md#start-locally), run `npm ci` and `npm run build` on the host. Provision accounts from a trusted terminal with database access. Each command prompts for a hidden 12–256 character password. Automation can supply one line through standard input. Keep passwords out of command arguments. There is no public signup.

```sh
npm run account:create -- CUSTOMER customer@example.test
npm run account:create -- RIDER rider@example.test 2
npm run account:create -- RESTAURANT kitchen@example.test "Kitchen" 12.97 77.59
npm run account:create -- ADMIN admin@example.test
```

Riders take a capacity of 1–20. Restaurants take a name, latitude and longitude. Send JSON with `email` and `password` to `POST /api/auth/login` to receive `id`, `role` and `token`. Use `Authorization: Bearer <token>` on protected requests or enter the token in Swagger's Authorize dialog. Tokens expire after one hour. Identity and role come from signed claims and remain valid until expiry or key rotation. Log in again for a fresh token.

- `GET /api/auth/me` returns the authenticated ID and role.
- `GET /api/riders/:id` returns ID and capacity to the rider or an admin. Missing or invalid credentials return 401. Access outside the permitted role or ownership returns 403.

## Test accounts

Set `ENABLE_EVAL=true` only on an isolated test instance and restart the API. Anyone with access can create persistent test accounts and receive their tokens. The route returns 404 and is absent from OpenAPI when disabled. Send JSON to `POST /api/eval/actors`.

```json
{
  "riders": 1,
  "restaurants": 1,
  "customers": 1,
  "near": { "lat": 12.97, "lng": 77.59 },
  "rider_capacity": 2
}
```

Each count accepts 0–5,000 and capacity accepts 1–20. Each call creates a new batch in one transaction. Restaurants and initial rider locations are within 500 m of the supplied point. Riders receive a fresh heartbeat. The response has this shape with placeholder IDs and tokens.

```json
{
  "riders": [{ "id": "<uuid>", "token": "<jwt>", "capacity": 2 }],
  "restaurants": [{ "id": "<uuid>", "token": "<jwt>" }],
  "customers": [{ "id": "<uuid>", "token": "<jwt>" }]
}
```

## Orders

In [Swagger](http://127.0.0.1:3000/docs), authorize with a customer token. For `POST /api/orders`, set `Idempotency-Key` to a fresh value such as `lunch-001`. Replace the example restaurant ID with a real restaurant ID from [account provisioning](#accounts-and-authentication) or [test accounts](#test-accounts).

```json
{
  "restaurant_id": "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  "delivery": { "lat": 12, "lng": 77 },
  "items": [
    { "name": "Rice", "quantity": 2, "unit_price": 250 },
    { "name": "Water", "quantity": 1, "unit_price": 50 }
  ]
}
```

The mock service accepts submitted prices without a menu lookup. It calculates the total in integer minor units, the same unit used for payment amounts. Supply 1–100 items with nonblank names up to 200 characters, positive integer quantities and nonnegative integer prices. Quantities, prices and total must fit a signed 32-bit integer. The total must be positive. Send only the documented fields. Latitude ranges from −90 to 90 and longitude from −180 to 180.

The example returns HTTP 201 with a generated ID and this shape.

```json
{
  "id": "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb",
  "status": "PLACED",
  "total": 550
}
```

- Keys are case-sensitive, scoped to the customer and contain 1–255 visible ASCII characters excluding commas. Reusing a key with the same input returns the original 201 body even after status changes. JSON property order, UUID case and surrounding item name whitespace are normalized. Item order matters. Changed input returns 409.
- `GET /api/orders/:id` returns the current snapshot with the same fields. Access is limited to the customer, restaurant, currently assigned rider and admins.
- `POST /api/orders/:id/status` accepts a JSON body such as `{"status":"CANCELLED"}` and returns the updated snapshot with HTTP 200. To try cancellation locally, use the original customer token and a newly placed order.

| Change                        | Who can perform it                        |
| ----------------------------- | ----------------------------------------- |
| PLACED → ACCEPTED             | Order restaurant after successful payment |
| ACCEPTED → READY              | Order restaurant                          |
| READY → PICKED_UP → DELIVERED | Rider with the accepted offer             |
| PLACED → CANCELLED            | Order customer, order restaurant or admin |
| ACCEPTED or READY → CANCELLED | Order restaurant or admin                 |

Delivered and cancelled orders are final. Invalid input returns 400, missing or invalid tokens 401, unauthorized actors 403, unknown resources 404 and conflicting transitions or pending payment 409.

Each transition records an event. READY also queues a dispatch job in the same transaction. Delivery and cancellation release reserved capacity.

## Payments

To simulate a provider locally, create an order and run the following from the host. Replace the example UUID and amount with the returned `id` and `total`. The optional last argument is the provider event ID. Omit it to generate a UUID.

```sh
npm run payment:send -- bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb 550 evt-001
```

The helper posts to loopback on `PORT` and prints the result. A successful payment returns HTTP 200 and `{"received":true}`. The order stays PLACED until its restaurant submits `{"status":"ACCEPTED"}`. Repeating the payment returns 409 and the helper exits with a nonzero code.

Providers send `POST /api/payments/webhook` with `Content-Type: application/json` and `X-Signature: t=<unix seconds>,v1=<hex digest>`. Use the literal UTF-8 value of `PAYMENT_WEBHOOK_SECRET` as the HMAC-SHA256 key. Sign the decimal timestamp, a period and the exact request bytes. Changes to whitespace or encoding after signing invalidate the signature. No bearer token is required.

```json
{
  "id": "evt-001",
  "type": "payment.succeeded",
  "data": { "order_id": "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb", "amount": 550 }
}
```

Use a unique event ID of 1–255 characters without whitespace or control characters. The amount must match the order total in integer minor units. Payment success, the provider event and the order history entry commit together.

| HTTP status | Meaning                                                                                |
| ----------- | -------------------------------------------------------------------------------------- |
| 400         | Invalid JSON or event fields                                                           |
| 401         | Missing or invalid signature, or timestamp more than 300 seconds in the past or future |
| 404         | Unknown order                                                                          |
| 409         | Reused event ID, already paid order, mismatched amount or cancelled order              |

Cancellation remains final. A payment arriving afterward has no effect. If payment commits first, the usual cancellation rules apply. Refunds and reconciliation are outside this mock provider.

Local setup and CI generate separate secrets. Use a separate webhook secret for each environment. The mock provider and the API must use the same value. Keep secrets out of source control, logs and request examples.

## Dispatch

Compose runs the API and worker as separate services built from the same Dockerfile. The worker waits for the migrated queue, then polls every 200 ms while idle. Check `docker compose logs --tail 50 worker` for startup or retry messages. The worker needs the database URL and radius. It does not need JWT or payment secrets. Stop it with `docker compose stop worker` and resume with `docker compose start worker`. Queued jobs survive a restart.

1. Place and pay for an order. Keep the rider's location fresh near the restaurant.
2. As the restaurant, mark the order ACCEPTED and then READY. The HTTP request queues work. The worker reserves one available slot for the nearest eligible rider and creates a pending offer.
3. As that rider, call `GET /api/riders/:id/offers`. Only pending, unexpired offers appear. An empty list is `{"offers":[]}`. Example response

```json
{
  "offers": [
    {
      "offer_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "order_id": "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
    }
  ]
}
```

4. Send a POST with no body to `/api/riders/:id/offers/:offerId/accept` or `/api/riders/:id/offers/:offerId/reject`. Use the rider's own bearer token and the returned offer ID. HTTP 200 includes both IDs and the offer status ACCEPTED or REJECTED.
5. An accepted offer assigns the rider. The order remains READY until that rider marks it PICKED_UP, then DELIVERED.

Invalid IDs return 400, missing or invalid credentials 401, unauthorized access 403 and unknown offers 404. An expired, cancelled or already answered offer returns 409. Acceptance requires a fresh location inside the radius and a database time strictly before the 30-second deadline, even if the worker is stopped. Failed eligibility or a late response releases the slot and queues redispatch. The worker also closes unanswered offers at or after expiry.

After rejection or expiry the worker tries the nearest untried eligible rider first. It never repeats a rejected order for that rider. A timed-out rider can be considered again 60 seconds after expiry when no untried candidate qualifies. With nobody available, retries wait 2, 4, 8 and then 15 seconds between attempts while the order remains READY.

## Rider location

Authorize in [Swagger](http://127.0.0.1:3000/docs) with a rider token and use that rider's UUID for `POST /api/riders/:id/location`. Send a JSON ping every five seconds. Only numeric WGS84 latitude (−90 to 90) and longitude (−180 to 180) are accepted.

```json
{ "lat": 12.97, "lng": 77.59 }
```

HTTP 200 returns the rider ID and database heartbeat in UTC. Example response

```json
{
  "rider_id": "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
  "last_seen_at": "2026-12-21T12:00:00.000Z"
}
```

Invalid coordinates, client timestamps, extra fields or malformed IDs return 400. Missing or invalid JWTs return 401. Other riders and all other roles, including admins, receive 403. A missing rider profile returns 404.

Each ping replaces one latest position. At 60 seconds without an update a rider drops out of the internal search. A fresh ping restores eligibility if a slot is free. Pending and accepted offers occupy slots. Candidates within the configured radius (including the boundary) appear once each, nearest first, with rider ID breaking ties. The worker rechecks eligibility under lock before reserving capacity.

## Surge-aware assignment

Apply migrations through `0004_surge_dispatch` before starting this API and worker, even with surge disabled. Start the updated API before enabling surge on workers. Set `ENABLE_SURGE=true` on the worker and restart it to allow expansion. No prices, customer promises or API payloads change.

1. Search within the normal radius first. If the worker reserves a slot, it skips the pressure query.
2. If no slot was reserved and surge is enabled, count waiting orders and free slots within the normal radius of this restaurant. Include orders at nearby restaurants based on pickup location. Count only paid READY orders without a pending or accepted offer. A rider with two free slots contributes two if their last ping is less than 60 seconds old.
3. Expand only when waiting orders meet the minimum and outnumber free slots. The second search uses the same nearest-rider ordering, rejection history, cooldown and capacity checks. With the defaults, three waiting orders and no local slots allow an offer to a rider 6 km away. Once only two orders are waiting, the next dispatch attempt stays within 5 km.
4. If still unmatched during a shortage, retry after 2, 4, then at most 5 seconds by default. Each attempt checks pressure afresh. Existing retry counts carry over when pressure falls. Database errors keep the original failure backoff.

Each offer keeps its own radius for 30 seconds. The API checks the latest location against that stored limit, even if pressure drops or surge is disabled. Pre-migration offers use the API's normal radius. An expanded assignment can increase travel time. The ETA uses the rider's live position. See [operational metrics](#operational-metrics) for offer outcomes.

## Two-order routes

Apply migration `0003_delivery_batches` before starting this API version, even when batching is disabled. Use `ENABLE_BATCHING=true` on the API to allow new pairs. Restarting with the flag off stops new pair formation. Existing pairs keep their sequence until a member is delivered or cancelled.

Send the optional header `X-Allow-Batching: true` on the offer acceptance that should try to form a pair. No request body is needed. An omitted header or `false` accepts the offer independently. Other values or repeated headers return 400 without consuming the offer. When the feature is disabled, even a valid opt-in accepts independently. The 30-second deadline and response shape stay the same.

An opt-in can combine the new order with an earlier order the same rider accepted without the header. Both orders must still be READY at the same restaurant. The rider must have no active pair. Dispatch still selects the nearest eligible rider and reserves one slot per offer. The oldest compatible accepted order wins. Extra slots and incompatible orders remain independent. After opting in, check the rider route before delivery.

Both sequences share the approach and pickup. The planner compares PostGIS distances via each first stop against the other customer's direct trip. It adds the extra travel time rounded up to seconds and one handoff buffer. The shortest route within the detour limit wins, with order ID breaking a tie. The limit applies when pairing. Later motion can change the ETA. The estimate uses configured speed and straight-line distances.

The assigned rider can use `GET /api/riders/:id/route` with their bearer token. It returns `{"batch":null}` when there is no active pair. For example, after one pickup, the response can look like this.

```json
{
  "batch": {
    "pickup_order_ids": ["bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"],
    "delivery_order_ids": [
      "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
      "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
    ]
  }
}
```

Use the existing status endpoint for each order. Pick up both in either order and then follow the delivery sequence. An early or out-of-order delivery returns 409. After the first delivery, the remaining assignment continues independently. A permitted cancellation before pickup releases only the cancelled order's slot.

Customer tracking includes the shared pickup until both orders are picked up. The second ETA includes the first stop and its handoff. Both customers receive fresh snapshots when a route changes. The original promises stay fixed. Neither tracking nor support exposes the other customer's order ID or destination.

## Live tracking

Only the customer who placed the order can open `GET /api/orders/:id/track`. Set `CUSTOMER_TOKEN` and `ORDER_ID` in your shell. In Bash, use the following command to read events as they arrive.

```bash
curl -N -H "Authorization: Bearer $CUSTOMER_TOKEN" "http://127.0.0.1:3000/api/orders/$ORDER_ID/track"
```

Browser clients should use streaming fetch with the Authorization header. Keep tokens out of URLs. Parse complete blank-line-delimited frames and ignore comments beginning with `:`. Each `tracking` event replaces the previous state.

```text
event: tracking
data: {"order_id":"00ae7545-4ee4-4fb7-8869-4e5a339fb26c","status":"PICKED_UP","assigned":true,"location":{"lat":12,"lng":77,"last_seen_at":"2026-12-21T12:10:00.000Z"},"promised_at":"2026-12-21T12:20:00.000Z","eta_seconds":240,"eta_at":"2026-12-21T12:14:00.000Z","observed_at":"2026-12-21T12:10:00.000Z"}

```

An initial snapshot arrives on every connection. Updates follow status changes, rider acceptance and pings. A heartbeat comment and refresh run every 15 seconds. After 60 seconds without a ping, location and rider ETA become null while the assignment remains. Pending offers disclose no coordinates. Delivery and cancellation send one final snapshot with assignment cleared and no GPS or ETA, then close. Stop reconnecting after either terminal status. For interruptions or slow clients reconnect with backoff for the latest snapshot. Obtain a fresh token after JWT expiry. Intermediate events can be combined and are not replayed.

Disable response buffering, caching and compression for this route at the reverse proxy. Set the idle timeout above 15 seconds and forward Authorization. The API sends `X-Accel-Buffering: no` and `Cache-Control: no-store, no-transform`. Each API instance uses a dedicated PostgreSQL LISTEN connection when tracking starts. Use a direct or session-pooled connection.

### Delivery estimates

Restaurant acceptance sets `promised_at` once using preparation, pickup, travel from the restaurant to the destination and handoff. During preparation the countdown follows that original estimate. READY with a fresh assigned rider includes travel to pickup, pickup time, delivery travel and handoff. After pickup only remaining delivery travel and handoff count. PostGIS uses straight-line geography distances, so road conditions and traffic can change actual arrival. Times are UTC. The remaining duration is in seconds at `observed_at`. Both live ETA fields are null before acceptance, while waiting for assignment at READY, without required evidence, and after completion or cancellation.

Configure the API with integer `ETA_PREP_MINUTES` (15), `ETA_PICKUP_MINUTES` (2), `ETA_HANDOFF_MINUTES` (1) and `ETA_SPEED_KMH` (20). Durations allow zero. Speed must be positive. All have a maximum of 1440. Restart the API after changes. Existing promises are retained.

## AI support

Send a customer bearer token to `POST /api/support/ask`. Use the UUID of an order belonging to that customer. The question must contain non-whitespace text and fit within 500 characters.

```json
{
  "order_id": "00ae7545-4ee4-4fb7-8869-4e5a339fb26c",
  "question": "Why is my order late?"
}
```

An overdue READY order without an accepted rider or expired offer can return the following response.

```json
{
  "answer": "Your order is ready and awaiting a rider. The promised delivery time has passed. No rider has accepted the order yet.",
  "status": "READY",
  "eta_seconds": null,
  "delay_reason": "RIDER_UNAVAILABLE",
  "grounded": true,
  "source": "gemini"
}
```

For “Where is my order?” the response includes the current stage and ETA when available, with a null delay reason. Use the tracking stream for coordinates. Each request stands alone. The server verifies ownership before inference and rereads the order after tool selection. Gemini receives only recognized English support words. It receives no order record, IDs, GPS or tool results. It selects one parameterless function, `get_order_tracking` or `get_delay_analysis`. The server supplies the authorized order, executes the tool and composes the answer from database facts. Model prose is discarded. `source` identifies how the function was selected. Missing credentials, a timeout, a quota error or an invalid selection use the local fallback. Database and authorization failures remain errors.

Set `GEMINI_API_KEY` privately on the API only. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. Set it to `gemini-3.8-flash` to override the default. `AI_TIMEOUT_MS` defaults to 5000 and accepts 100–15000. Restart the API after changes. Each question makes at most one provider request, with storage disabled. Check provider quotas and billing before enabling it. Leave the key empty for offline operation.

Administrators can read the most recent 50 assessments, newest first, at `GET /api/admin/support/delays`. Each delay inquiry records an assessment with the order ID, classification, evidence and timestamp. These are point-in-time observations. No background scan runs. An active order is late only after its original promise. Missing promises yield unknown timing. Pending payment can still be reported. The classification describes the observed stage. An unassigned rider means nobody has accepted yet. Stale GPS cannot explain a delay by itself. The service makes no claims about traffic, weather or rider supply.

## Rate limits

Each API process keeps a separate request allowance for each operation and verified actor. Changing a token, order ID or rider ID keeps the same allowance for that actor. Login and test account creation use the connection's source IP. Health probes, Swagger and the signed payment webhook are exempt. The test account endpoint is still disabled unless `ENABLE_EVAL=true`.

The burst is the initial and maximum number of requests. Each admitted request spends one token. Tokens refill continuously up to the maximum. JWT and role checks run first. Validation and ownership checks inside a handler can still consume a token. A new tracking connection spends one token. Subsequent SSE events and heartbeats do not.

| Operation                                                   |   Burst | Time to restore one request |
| ----------------------------------------------------------- | ------: | --------------------------: |
| `POST /api/auth/login` per IP                               |      10 |                         6 s |
| `POST /api/eval/actors` per IP                              |      12 |                         5 s |
| `GET /api/auth/me` and `GET /api/riders/:id`                | 30 each |                      250 ms |
| `POST /api/riders/:id/location`                             |      30 |                      500 ms |
| `GET /api/riders/:id/offers`                                |      30 |                      100 ms |
| `GET /api/riders/:id/route`                                 |      30 |                      100 ms |
| `POST /api/riders/:id/offers/:offerId/accept` and `/reject` | 30 each |                      200 ms |
| `POST /api/orders`                                          |      60 |                      200 ms |
| `GET /api/orders/:id`                                       |      60 |                      100 ms |
| `POST /api/orders/:id/status`                               |     120 |                       50 ms |
| `GET /api/orders/:id/track`                                 |      30 |                         2 s |
| `POST /api/support/ask`                                     |      20 |                         3 s |
| `GET /api/admin/support/delays`                             |      20 |                         1 s |
| `GET /api/admin/metrics`                                    |      10 |                         1 s |

On HTTP 429 the handler has not run. Wait at least the number of whole seconds in `Retry-After` before retrying. Reuse the original idempotency key for the same order creation. A retry does not extend an offer's 30-second deadline. The error body uses the usual request ID.

```json
{
  "error": {
    "code": "TOO_MANY_REQUESTS",
    "message": "Too Many Requests",
    "request_id": "<request-id>"
  }
}
```

Each operation holds at most 16,384 identities. When full, new identities receive 429 until an idle entry can be removed. Entries become eligible for removal after a full burst's refill time without a successful debit. Restarting the API clears limits and HTTP counters. Multiple replicas have independent allowances. The server ignores forwarded IP headers, so clients behind the same proxy share the two IP limits. Review proxy trust and shared limits before scaling out.

## Operational metrics

Use an admin bearer token with `GET /api/admin/metrics`. The response is JSON with `Cache-Control: no-store`. Missing or invalid tokens return 401, other roles return 403, and unavailable queue data returns 503. See `/docs` for a sample.

- `http` lists operations seen by this process. Each entry has cumulative `requests`, `client_errors` (4xx), `server_errors` (5xx) and `rate_limited` (the 429 subset of 4xx). `samples` and `p95_ms` cover the latest 256 responses per operation, including errors. Tracking measures time to opening the stream. Labels use route templates, with other paths grouped as `OTHER`. Metrics omit query strings, identities, IPs, credentials and payloads.
- `active_streams` counts open customer tracking streams on this process. Closing a connection or reaching a terminal status releases the count.
- `queue` reads the shared PostgreSQL job table on demand. `dispatch_jobs` and `expiry_jobs` include scheduled work. `due_dispatch` and `due_expiry` count jobs due now. `retried_jobs` counts queued rows with attempts above zero. `oldest_due_ms` is zero when no jobs are overdue. Expiry jobs can outlive an offer until the worker rechecks it.

- `surge` covers expanded offers created in the last 15 minutes across all workers. `offered` counts them all, `accepted` counts those ever accepted, `pending` counts those awaiting a response before the deadline, and `expired` includes overdue pending offers even before cleanup. These counts omit ordinary offers. Rejected and cancelled offers remain in the total.
