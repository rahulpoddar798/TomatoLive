import assert from 'node:assert/strict';

export const windowMs = 120000;
export const drainMs = 60000;

export function cutoff(orders, start) {
  const end = start + windowMs;
  const at_cutoff = {};
  for (const stage of [
    'submitted',
    'created',
    'ready',
    'assigned',
    'picked',
    'confirmed',
  ]) {
    at_cutoff[stage] = orders.filter((o) => o[stage] < end).length;
  }
  assert.equal(at_cutoff.submitted, orders.length, 'Missed arrival window');
  const last = Math.max(...orders.map((o) => o.confirmed));
  assert.ok(last <= end + drainMs, 'Drain deadline exceeded');
  return { at_cutoff, drain_ms: Math.ceil(Math.max(0, last - end)) };
}

export function misses(report) {
  const targets = {
    ready_to_first_offer: 2000,
    accept: 300,
    location: 200,
    tracking: 1000,
  };
  return Object.keys(targets).filter(
    (key) => report[key].p95_ms >= targets[key],
  );
}

export function timings(values) {
  assert.ok(
    values.length && values.every((n) => Number.isFinite(n) && n >= 0),
    'Missing or invalid timing',
  );
  const sorted = values.toSorted((a, b) => a - b);
  const percentile = (p) =>
    Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return {
    samples: sorted.length,
    p50_ms: percentile(0.5),
    p95_ms: percentile(0.95),
    p99_ms: percentile(0.99),
  };
}

// Use microsecond precision for half-open [offered,closed) reservations.
// A final status alone would hide a duplicate that was subsequently released.
export function auditOffers(rows, orders, riders) {
  const slots = new Map(),
    lastClose = new Map(),
    assignments = new Map(),
    events = [];
  let expired = 0,
    reused = 0;
  const capacity = new Map(riders.map((r) => [r.id, r.capacity]));
  for (const row of rows.toSorted((a, b) => a.start - b.start)) {
    const { id, rider, slot, start, end, deadline, accepted, status } = row;
    assert.ok(orders.has(id), 'Unexpected order');
    assert.ok(
      slot >= 1 && slot <= capacity.get(rider),
      'Unprovisioned capacity',
    );
    assert.ok(
      end !== null && end >= start && deadline - start === 30000000,
      'Invalid reservation',
    );
    const key = rider + '/' + slot;
    assert.ok(
      !slots.has(key) || slots.get(key) <= start,
      'Overlapping slot reservations',
    );
    assert.ok(
      !lastClose.has(id) || lastClose.get(id) <= start,
      'Overlapping order reservations',
    );
    if (slots.has(key)) reused++;
    slots.set(key, end);
    lastClose.set(id, end);
    events.push([start, 1], [end, -1]);
    if (status === 'EXPIRED') {
      assert.ok(accepted === null && end >= deadline, 'Invalid expiry');
      expired++;
      continue;
    }
    assert.equal(status, 'COMPLETED');
    assert.ok(
      accepted !== null &&
        accepted >= start &&
        accepted < deadline &&
        end >= accepted,
      'Late or missing acceptance',
    );
    assert.ok(!assignments.has(id), 'Double assignment');
    assert.equal(
      orders.get(id).rider.id,
      rider,
      'Assignment disagrees with HTTP',
    );
    assignments.set(id, rider);
  }
  assert.equal(assignments.size, orders.size, 'Missing assignment');
  let peak = 0,
    used = 0;
  for (const [, delta] of events.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    used += delta;
    peak = Math.max(used, peak);
  }
  return {
    assignments: assignments.size,
    expired,
    peak_slots: peak,
    reused_slots: reused,
  };
}

export async function audit(db, orders, riders) {
  const { rows } = await db.query(`
    SELECT order_id AS id,rider_id AS rider,slot_no AS slot,status,
      (extract(epoch from offered_at)*1000000)::float8 AS start,
      (extract(epoch from expires_at)*1000000)::float8 AS deadline,
      (extract(epoch from accepted_at)*1000000)::float8 AS accepted,
      (extract(epoch from closed_at)*1000000)::float8 AS "end"
    FROM dispatch_offers`);
  const occupancy = auditOffers(rows, orders, riders);
  const history = await db.query(`
    WITH timeline AS (
      SELECT order_id, min(created_at) FILTER (WHERE kind='STATUS_CHANGED' AND status='READY') AS ready,
      array_agg(CASE WHEN kind='STATUS_CHANGED' THEN status::text ELSE kind END ORDER BY id)
      FILTER (WHERE kind IN ('ORDER_CREATED','PAYMENT_SUCCEEDED','STATUS_CHANGED','OFFER_ACCEPTED')) AS stages
      FROM order_events GROUP BY order_id
    ), offers AS (
      SELECT order_id,min(offered_at) AS first_offer FROM dispatch_offers GROUP BY order_id
    )
    SELECT o.id, stages, (extract(epoch from first_offer-ready)*1000)::float8 AS delay
    FROM orders o JOIN timeline t ON t.order_id=o.id JOIN offers f ON f.order_id=o.id
    JOIN payment_events p ON p.order_id=o.id AND p.amount=o.total AND p.type='payment.succeeded'
    WHERE o.status='DELIVERED' AND o.payment_status='SUCCEEDED'`);
  assert.equal(history.rowCount, orders.size);
  assert.equal(new Set(history.rows.map((r) => r.id)).size, orders.size);
  for (const row of history.rows) {
    assert.ok(orders.get(row.id)?.delivered, 'Missing customer confirmation');
    assert.deepEqual(row.stages, [
      'ORDER_CREATED',
      'PAYMENT_SUCCEEDED',
      'ACCEPTED',
      'READY',
      'OFFER_ACCEPTED',
      'PICKED_UP',
      'DELIVERED',
    ]);
  }
  return {
    ...occupancy,
    ready_to_first_offer: timings(history.rows.map((r) => r.delay)),
  };
}
