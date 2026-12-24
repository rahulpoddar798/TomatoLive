# Database design

[Drizzle schema](../src/database/schema.ts) · [Versioned SQL](../migrations/) · [Database checks](../tests/database/verify.js)

PostgreSQL holds the latest location and all durable state. The diagram shows the 19 foreign keys across 14 application tables. The PostGIS catalog and migration ledger are infrastructure tables.

```mermaid
erDiagram
    users ||--o| restaurants : operates
    users ||--o| riders : rides
    users ||--o{ orders : places
    restaurants ||--o{ orders : receives
    orders ||--o{ order_items : contains
    orders ||--o{ order_events : records
    users |o--o{ order_events : acts
    orders ||--o{ payment_events : verifies
    orders ||--o{ idempotency_keys : owns
    orders ||--o{ delay_classifications : explains
    riders ||--o{ rider_slots : provisions
    riders ||--o| delivery_batches : follows
    orders ||--o| delivery_batches : first_delivery
    orders ||--o| delivery_batches : second_delivery
    riders ||--o| rider_locations : reports
    rider_slots ||--o{ dispatch_offers : reserves
    orders ||--o{ dispatch_offers : generates
    orders ||--o{ dispatch_jobs : schedules
    dispatch_offers |o--o{ dispatch_jobs : expires
```

## Reading the model

- Customers and admins use `users.id` directly. Restaurant and rider profiles share their user's UUID. Composite foreign keys check the profile or customer role. Credentials may be absent for evaluation actors.
- The order, payment and offer statuses are independent. The API and database use integer minor units. Orders require a positive total. A payment must match the order total. Provider IDs deduplicate events and a partial index permits only one successful payment per order. An order beyond PLACED must be paid unless cancelled. Refund handling is outside this phase.
- Order items snapshot names, quantities and unit prices. Compute the total in the order service. The order timeline uses timestamp and identity for ordering. Its trigger rejects updates and deletes. A null actor denotes a system event. Delay evidence is JSON, and the original promised time is separate from a moving ETA.
- The pair of customer ID and key uniquely identifies a creation attempt. An owner foreign key prevents a replay record from referencing someone else's order.
- Count a rider's slots to get capacity. The worker may use only provisioned slots. Keep slots with historical references. Capacity reduction would require a future retirement policy. Pending and accepted offers share the same two partial unique indexes, one for order and one for slot. An accepted offer represents the assignment. Terminal rows preserve history without occupying capacity.
- Expiry jobs reference an offer belonging to the same order. Dispatch jobs carry no offer ID. Delete a job when handled, or advance its due time and attempts in the same transaction.
- The database enforces row shape and uniqueness. Service authorization, legal transitions, computing current eligibility and checking deadlines after locks remain work for the corresponding feature phases.

## Spatial data

Use the schema's `wgs84({lng, lat})` expression for writes. X is longitude and Y is latitude. The generated geometry type alone omits SRID, so checks require 4326 and reject empty or out-of-range points. Upsert by rider ID with a fresh server heartbeat on every ping. The GiST expression index matches the geography cast below. Distances are in meters.

```sql
SELECT rider_id, ST_Distance(position::geography, pickup::geography) AS distance_m
FROM rider_locations
JOIN restaurants ON restaurants.id = $1
WHERE last_seen_at > statement_timestamp() - interval '60 seconds'
  AND ST_DWithin(position::geography, pickup::geography, $2 + 0.001)
  AND ST_Distance(position::geography, pickup::geography) <= $2
  AND EXISTS (
    SELECT FROM rider_slots s WHERE s.rider_id = rider_locations.rider_id
    AND NOT EXISTS (
      SELECT FROM dispatch_offers o
      WHERE o.rider_id = s.rider_id AND o.slot_no = s.slot_no
        AND o.status IN ('PENDING', 'ACCEPTED')
    )
  )
ORDER BY distance_m, rider_id;
```

The [candidate query](../src/location/availability.ts) takes a restaurant UUID and a radius in meters. The indexed search adds 1 mm to account for geodesic rounding. The exact distance comparison applies the inclusive configured radius. The slot check returns each rider once. A result is a snapshot and requires a fresh check before reservation. No scheduled offline sweep is needed. Tests inspect the query plan with 3,000 additional distant riders.

The [dispatcher](../src/dispatch/dispatch.ts) joins candidates to individual free slots, accounts for rejection and expiry history and locks one slot with SKIP LOCKED. It then locks the location for a freshness and distance check. The active order and slot indexes arbitrate concurrent inserts.

## Transaction conventions

Use PostgreSQL READ COMMITTED and Drizzle's transaction callback. Pass the callback's transaction handle to every participating query. Keep network calls and rider wait time outside the transaction.

1. Workers lock a due job in run time and ID order with `FOR UPDATE SKIP LOCKED`. One worker holds that row through the state change and job deletion or rescheduling. A rollback makes the original job available again.
2. Lock the order first among domain rows, then the existing offer if any, then capacity slots by rider ID and slot number. HTTP handlers may insert jobs but never wait on existing queue rows while holding an order lock. Leave stale timeout rows for workers to recheck by offer ID.
3. Recheck status, payment, ownership and heartbeat after locking. Use the database clock after locks are acquired for offer expiry. Record acceptance from the same database clock and require it to be strictly before expiry. A slot stays occupied until the offer is closed. Set the terminal status and closing timestamp together.
4. Commit timeline entries and the corresponding state changes together. Insert a dispatch job in the transaction that marks an order ready. Save the creation response and customer key before the creating transaction commits. On a duplicate key roll back the entire attempted creation, then compare the committed fingerprint before replay.
5. Only retry the whole transaction on serialization failure or deadlock with bounded backoff. Handle unique conflicts according to their named constraint. Re-evaluate candidates after a dispatch conflict.

The worker deletes the claimed job in the processing transaction. Failure rolls back the deletion. A successful reservation creates an expiry job using the exact database deadline. Unavailable work gets a new due time and incremented attempt count. Each expiry targets its original offer ID, so a stale job cannot close a replacement. Rider actions lock the order, offer and slot before answering. A failed eligibility check or late response commits release and requeue before reporting a conflict.

## Surge-aware dispatch

Migration 0004 adds `dispatch_offers.radius_meters` and `surge`. New reservations write a positive radius and a flag indicating that the selected candidate was beyond the base radius. Existing offers have a null radius and use the configured base radius at acceptance. The check constraint requires a saved radius for every expanded offer. Disabling expansion leaves outstanding offers intact.

After a failed normal reservation, the enabled worker reads both zone counts in one statement. The zone is a circle around the current pickup. The `ready_by_pickup` partial index covers paid READY orders. An anti-join excludes pending and accepted offers. The other count reuses the indexed rider search and counts each unoccupied slot. Supply measures local capacity across the zone, while individual rejection and cooldown rules apply during selection. Concurrent workers may observe different counts. Each reservation still requires the order lock, a locked eligible slot, a fresh location and the existing unique indexes.

The API reads aggregate expanded-offer outcomes from committed rows in the same snapshot as queue metrics. The partial `recent_surge_offers` index supports the 15-minute creation window. A rolled-back offer contributes nothing. This window measures expanded offers, including retries to different riders, so it cannot be used as a count of distinct orders or waiting zones.

## Two-order transactions

Migration 0003 adds `delivery_batches`. The rider primary key permits one active pair per rider. Two foreign keys reference distinct orders in delivery order. Accepted offers retain their slots. The service verifies matching rider, restaurant, payment and status using those assignments. No new queue job or additional slot is needed.

When pairing is enabled and the accepting rider sends `X-Allow-Batching: true`, acceptance locks the rider after its own order, offer and slot, before rechecking eligibility and the deadline. The opt-in applies to this attempt only. A later opt-in may pair with an earlier independent assignment. Assigned status changes also lock the rider after their own order and offer. A fresh statement after the rider lock reads the committed route or candidate orders. Status changes lock their order with `FOR NO KEY UPDATE`, which allows a concurrent foreign-key reference while still serializing status updates. Pairing never requests an update lock on the sibling order.

The transaction that accepts the second offer inserts the route. Pickup and delivery checks run under the same rider lock. The first delivery or an allowed cancellation removes the pair. Notifications for both orders are transactional. A rollback keeps the prior route and offer states. The tracking query uses one snapshot for both stops and returns only the requesting customer's data.

## Dispatch recovery

Workers claim due jobs with `FOR UPDATE SKIP LOCKED`, then lock the order. Deleting the job, reserving a slot, recording an event and scheduling follow-up work commit together. Losing the connection before commit restores the job. After commit, a repeated claim observes the current order and offer. An early timeout restores its deadline if needed. Only a pending offer with the matching ID can expire. A late acceptance fails even if the worker is down.

For serialization failures and deadlocks after claim, the worker retries the same job after 25 and 50 ms. Other errors after claim, or exhausted retries, roll back and defer a still-due, unchanged job. Another worker can win the claim during rollback. Delays use the job attempt counter (2, 4, 8, then 15 seconds). Warnings identify the job and delay. No rider availability also increases attempts, so use the logs to distinguish failure from normal waiting. Database outages use a separate worker backoff capped at two seconds.

On startup and every 15 seconds between claims, each worker locks up to 50 eligible orders, skipping busy rows. A fresh snapshot rechecks the missing work. Paid READY orders without an active offer or dispatch job get a dispatch job. Pending offers on paid READY orders without a timeout get one at their original deadline. Existing retries and accepted assignments survive, even if a rider goes offline. The limit bounds repairs per pass. Scans can examine more rows and a backlog can take multiple passes. Persistent failures need operator investigation. Recovery never cancels an order.

Run these read-only queries in PostgreSQL and compare samples across several cycles. If the oldest due time stays fixed or overdue offers accumulate, check `docker compose logs --tail 50 worker`, database connectivity and migration status before restarting the worker. Avoid manually releasing slots or deleting jobs.

```sql
SELECT kind, count(*) AS due, min(run_at) AS oldest_due, max(attempts) AS max_attempts
FROM dispatch_jobs WHERE run_at <= statement_timestamp() GROUP BY kind;

SELECT count(*) AS overdue_pending FROM dispatch_offers
WHERE status = 'PENDING' AND expires_at <= statement_timestamp();
```

## Migration workflow

1. Review `DATABASE_URL`. Use a dedicated PostgreSQL database with PostGIS available. Applying the extension needs appropriate privileges on a fresh database. The Compose image includes it.
2. Run `npm ci` and `npm run build`. From the repository root run `npm run db:migrate`. In the built container use `docker compose run --rm api npm run db:migrate`. Migrations run explicitly. The readiness endpoint checks PostGIS connectivity only.
3. A dedicated connection holds a session advisory lock until it closes. Use a direct connection for migrations. Drizzle records applied files in `drizzle.__drizzle_migrations`. Reapplying the same migration set leaves the ledger unchanged.
4. For schema edits, run `npm run db:generate -- --name=description`. Review and commit the SQL, metadata snapshots and journal together. Use custom migrations for extension and trigger changes. Keep applied files immutable. Restore a backup or add a corrective migration if a data change must be reversed.
5. Run `npm run db:check` for journal consistency and `npm run test:db` for data integrity. The latter creates an isolated database from template0 using the configured server, applies migrations twice and removes the temporary database afterward. It requires database creation and PostGIS installation privileges. Use the development or CI server for this check.

The tests include a selective GiST plan on 3,002 points, constraints, Drizzle coordinate round trips, job rollback, contention on both allocation indexes, dispatch process restarts and rider action races. Citywide throughput requires a separate load test.
