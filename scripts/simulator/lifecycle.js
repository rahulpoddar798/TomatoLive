import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { streamClient } from '../../tests/tracking/stream.js';

export async function transition(api, order, actor, status) {
  const value = await api('orders/' + order.id + '/status', actor, { status });
  assert.deepEqual(value, { id: order.id, status, total: order.total });
}

export async function prepare(
  api,
  orders,
  customer,
  restaurant,
  delivery,
  track,
) {
  const submitted = performance.now();
  const placed = await api(
    'orders',
    customer,
    {
      restaurant_id: restaurant.id,
      delivery,
      items: [{ name: 'Rice', quantity: 2, unit_price: 250 }],
    },
    201,
    { 'idempotency-key': randomUUID() },
  );
  assert.ok(placed.id && !orders.has(placed.id));
  assert.equal(placed.status, 'PLACED');
  assert.equal(placed.total, 500);
  const order = {
    ...placed,
    customer,
    track,
    submitted,
    created: performance.now(),
  };
  orders.set(order.id, order);
  const event = {
    id: randomUUID(),
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: order.total },
  };
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
    .update(t + '.' + JSON.stringify(event))
    .digest('hex');
  assert.deepEqual(
    await api('payments/webhook', null, event, 200, {
      'x-signature': 't=' + t + ',v1=' + signature,
    }),
    { received: true },
  );
  await transition(api, order, restaurant, 'ACCEPTED');
  await transition(api, order, restaurant, 'READY');
  order.ready = performance.now();
}

export async function accept(api, rider, order, offer, allowBatching = false) {
  assert.ok(order && !order.rider, 'Duplicate or unknown assignment');
  const answer = await api(
    'riders/' + rider.id + '/offers/' + offer.offer_id + '/accept',
    rider,
    null,
    200,
    allowBatching ? { 'X-Allow-Batching': 'true' } : {},
  );
  assert.deepEqual(answer, { ...offer, status: 'ACCEPTED' });
  assert.ok(!order.rider, 'Concurrent assignment');
  order.rider = rider;
  order.assigned = performance.now();
}

async function snapshot(order, status, seenAt) {
  for (;;) {
    const event = await order.stream.next();
    assert.ok(event, 'Tracking stream ended early');
    if (event === 'heartbeat') continue;
    assert.equal(event.order_id, order.id);
    if (
      event.status !== status ||
      (seenAt && event.location?.last_seen_at !== seenAt)
    )
      continue;
    return event;
  }
}

export async function pickup(base, api, order) {
  if (order.track) {
    order.stream = await streamClient(base)(order.id, order.customer);
    assert.equal((await snapshot(order, 'READY')).assigned, true);
  }
  await transition(api, order, order.rider, 'PICKED_UP');
  order.picked = performance.now();
  if (order.track) {
    const event = await snapshot(order, 'PICKED_UP');
    assert.ok(
      event.assigned && event.location && Number.isInteger(event.eta_seconds),
    );
    order.eta = event.eta_seconds;
  }
}

export async function ping(api, rider, point) {
  const sent = performance.now();
  const result = await api('riders/' + rider.id + '/location', rider, point);
  assert.equal(result.rider_id, rider.id);
  assert.ok(Number.isFinite(Date.parse(result.last_seen_at)));
  return { sent, point, seenAt: result.last_seen_at };
}

export async function deliver(api, order, ping) {
  if (order.track) {
    const event = await snapshot(order, 'PICKED_UP', ping.seenAt);
    order.propagation = performance.now() - ping.sent;
    assert.equal(event.location.lat, ping.point.lat);
    assert.equal(event.location.lng, ping.point.lng);
    assert.ok(
      Number.isInteger(event.eta_seconds) && event.eta_seconds !== order.eta,
      'ETA did not update after motion',
    );
  }
  await transition(api, order, order.rider, 'DELIVERED');
  if (order.track) {
    const event = await snapshot(order, 'DELIVERED');
    assert.equal(event.location, null);
    assert.equal(event.assigned, false);
    assert.equal(event.eta_at, null);
    assert.equal(await order.stream.next(), null);
  }
  const final = await api('orders/' + order.id, order.customer);
  assert.deepEqual(final, {
    id: order.id,
    status: 'DELIVERED',
    total: order.total,
  });
  order.delivered = true;
  order.confirmed = performance.now();
}
