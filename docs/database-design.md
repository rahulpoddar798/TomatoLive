# Database design

[Drizzle schema](../src/database/schema.ts) · [Versioned SQL](../migrations/) · [Database checks](../tests/database/verify.js)

PostgreSQL holds the latest location and all durable state. The diagram shows the 16 foreign keys across 13 application tables. The PostGIS catalog and migration ledger are infrastructure tables.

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

## Migration workflow

1. Review `DATABASE_URL`. Use a dedicated PostgreSQL database with PostGIS available. Applying the extension needs appropriate privileges on a fresh database. The Compose image includes it.
2. Run `npm ci` and `npm run build`. From the repository root run `npm run db:migrate`. In the built container use `docker compose run --rm api npm run db:migrate`. Migrations run explicitly. The readiness endpoint checks PostGIS connectivity only.
3. A dedicated connection holds a session advisory lock until it closes. Use a direct connection for migrations. Drizzle records applied files in `drizzle.__drizzle_migrations`. Reapplying the same migration set leaves the ledger unchanged.
4. For schema edits, run `npm run db:generate -- --name=description`. Review and commit the SQL, metadata snapshots and journal together. Use custom migrations for extension and trigger changes. Keep applied files immutable. Restore a backup or add a corrective migration if a data change must be reversed.
5. Run `npm run db:check` for journal consistency and `npm run test:db` for data integrity. The latter creates an isolated database from template0 using the configured server, applies migrations twice and removes the temporary database afterward. It requires database creation and PostGIS installation privileges. Use the development or CI server for this check.

The tests include a selective GiST plan on 3,002 points, constraints, Drizzle coordinate round trips, job rollback, contention on both allocation indexes, dispatch process restarts and rider action races. Citywide throughput requires a separate load test.
