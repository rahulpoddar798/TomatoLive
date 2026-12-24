# Tomato Live architecture

The HTTP request that marks an order READY commits the order and a dispatch job together. A worker finds a rider after commit. The API can return immediately, and restarting either process leaves the work in PostgreSQL.

```mermaid
flowchart LR
    Client["Customer, restaurant, rider or admin"] -->|JWT requests| API["NestJS and Fastify"]
    Provider["Mock payment provider"] -->|Signed webhook| API
    API -->|Orders, heartbeats and jobs| DB["PostgreSQL and PostGIS"]
    Worker["Dispatch worker"] -->|Claim jobs and reserve slots| DB
    DB -->|Change notifications| API
    API -->|SSE snapshots| Client
    API -->|Filtered question words| Gemini["Gemini"]
    Gemini -->|Tool choice| API
```

[Local Compose](README.md#start-locally) runs the API and worker separately. The hosted [supervisor](src/render.ts) runs migrations and coordinates both processes in one application service. A separate database service owns persistent state. Only the API needs a public HTTP endpoint. See [evaluation and measurements](docs/evaluation.md).

## One order from creation to delivery

1. **Create.** The API validates the JWT, role, ownership and input. [Order creation](src/orders/create-order.ts) computes the total in minor units and stores the PLACED response with the customer and idempotency key. A matching retry replays the response. A different request using that key conflicts.
2. **Pay and prepare.** The [webhook verifier](src/payments/verifier.ts) checks timestamp and HMAC over the timestamp and raw body. The payment transaction checks the amount and deduplicates events. A restaurant can mark a paid order ACCEPTED, then READY. Acceptance sets the original promised time.
3. **Reserve.** A [worker](src/dispatch/worker.ts) claims a due job with `FOR UPDATE SKIP LOCKED`. The [dispatcher](src/dispatch/dispatch.ts) locks the order, selects an eligible slot by distance and rechecks the rider location. A PENDING offer, its 30-second expiry job and the job change commit together. No transaction waits for the rider.
4. **Answer.** The [rider action](src/dispatch/offers.service.ts) locks the order, offer and slot. Acceptance requires a fresh location within the offer radius and database time strictly before expiry. A late response returns 409 even if the worker is down. When a pending offer expires, releasing the slot and scheduling the next attempt commit together. A stale timeout can only target its original offer.
5. **Deliver.** An ACCEPTED offer assigns the rider while the order stays READY. The assigned rider moves it to PICKED_UP and then DELIVERED. Closing the offer releases capacity. [Transition rules](src/orders/transitions.ts) also govern cancellation.

## Data model and concurrency

The [schema](src/database/schema.ts) defines these 14 tables. The [relationship diagram and transaction guide](docs/database-design.md) details the foreign keys and lock order.

| Tables                                  | Relationship and invariant                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `users`, `restaurants`, `riders`        | A restaurant or rider profile shares its user's ID. Customers and admins use the user record directly.                       |
| `orders`, `order_items`, `order_events` | One customer and restaurant per order, many item snapshots and an append-only timeline.                                      |
| `idempotency_keys`, `payment_events`    | One creation result per customer and key. Provider event IDs are unique. Each order can have at most one successful payment. |
| `rider_locations`, `rider_slots`        | At most one latest position per rider. Each provisioned slot holds one unit of capacity.                                     |
| `dispatch_jobs`, `dispatch_offers`      | Jobs schedule dispatch or expiry. An offer references one order and one rider slot.                                          |
| `delivery_batches`                      | One active pair per rider, with two ordered deliveries retaining their separate slots.                                       |
| `delay_classifications`                 | Each assessment references an order and captures evidence at the time of the question.                                       |

Two partial unique indexes cover both PENDING and ACCEPTED offers. `one_active_order` prevents a second rider reserving the order. `one_active_slot` prevents concurrent orders taking the same slot. The indexes enforce both limits even if workers initially see identical candidates.

A failed transaction rolls back the job claim. The worker retries transient conflicts and defers repeatedly failing jobs so others can proceed. [Repair](src/dispatch/repair.ts) checks up to 50 eligible orders at startup and every 15 seconds between claims. It restores missing work and preserves accepted assignments.

## Design trade-offs

- **Shared database.** Atomic queue writes avoid a separate broker and a second commit. Polling, location writes and orders share the database budget. Monitor due jobs and latency with [admin metrics](README.md#operational-metrics). In-memory rate limits reset on restart and apply per API process.
- **Latest location.** Five-second pings overwrite one row per rider. [PostGIS](src/location/availability.ts) filters by indexed geography and excludes heartbeats aged 60 seconds or more. This bounds storage but loses the historical route. Surge can widen a failed local search from 5 to 8 km during a shortage. The extra distance may increase pickup time.
- **Live snapshots.** PostgreSQL notifications prompt the API to reread state for the owning customer's [SSE stream](src/tracking/tracking.controller.ts). Reconnection and periodic refresh recover the latest state. Intermediate updates can be combined. A silent rider keeps the assignment but loses live GPS and rider ETA.
- **ETA and batching.** [Estimates](src/tracking/eta.ts) use straight-line distances, configured speed and handling times. Traffic can make them optimistic. [Opt-in batching](src/dispatch/batching.ts) checks both delivery sequences against a detour limit. It adds pickup and delivery constraints only to a formed pair.
- **Support.** [Gemini](src/support/gemini.ts) selects `get_order_tracking` or `get_delay_analysis` from filtered English words. The [service](src/support/support.service.ts) verifies ownership and builds the answer from current database facts. Local selection handles provider failures. This limits conversational flexibility and keeps order records, GPS and generated claims out of the model exchange.
