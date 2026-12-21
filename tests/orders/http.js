import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import console from 'node:console';
import { checkPayments, deliver, success } from '../payments/http.js';

export async function checkOrders(app, db, admin) {
  assert.match(
    (await db.query('SELECT current_database() AS name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  const base = '/api/orders';
  const fixtures = await app.inject({
    method: 'POST',
    url: '/api/eval/actors',
    payload: {
      riders: 2,
      restaurants: 2,
      customers: 2,
      rider_capacity: 2,
      near: { lat: 12, lng: 77 },
    },
  });
  assert.equal(fixtures.statusCode, 200);
  const {
    customers: [customer, other],
    restaurants: [kitchen, second],
    riders: [rider, spare],
  } = fixtures.json();
  const body = {
    restaurant_id: kitchen.id,
    delivery: { lat: 12, lng: 77 },
    items: [
      { name: 'Rice', quantity: 2, unit_price: 250 },
      { name: 'Water', quantity: 1, unit_price: 50 },
    ],
  };
  const request = async (actor, url, payload, key) => {
    const res = await app.inject({
      method: payload ? 'POST' : 'GET',
      url,
      payload,
      headers: {
        ...(actor ? { authorization: 'Bearer ' + actor.token } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      },
    });
    if (res.statusCode >= 400)
      assert.equal(res.json().error.request_id, res.headers['x-request-id']);
    return res;
  };
  const create = (key, payload = body, actor = customer) =>
    request(actor, base, payload, key);
  for (const actor of [rider, admin, kitchen])
    assert.equal((await create('x', body, actor)).statusCode, 403);
  assert.equal((await create('x', body, null)).statusCode, 401);
  assert.equal((await create()).statusCode, 400);
  assert.equal(
    (await create('x', { ...body, restaurant_id: randomUUID() })).statusCode,
    404,
  );
  const first = await create('x');
  assert.equal(first.statusCode, 201);
  const order = first.json();
  const id = order.id;
  assert.deepEqual(order, { id, total: 550, status: 'PLACED' });
  const retry = await create('x', {
    ...body,
    restaurant_id: kitchen.id.toUpperCase(),
    items: [{ ...body.items[0], name: ' Rice ' }, body.items[1]],
  });
  assert.equal(retry.statusCode, 201);
  assert.deepEqual(retry.json(), order);
  assert.equal(
    (await create('x', { ...body, delivery: { lat: 0, lng: 0 } })).statusCode,
    409,
  );
  const distinct = await create('x', body, other);
  assert.equal(distinct.statusCode, 201);
  assert.notEqual(distinct.json().id, id);
  const counts = async () =>
    (
      await db.query(
        `SELECT count(*)::int AS orders,
 (SELECT count(*)::int FROM order_items i JOIN orders o ON i.order_id=o.id WHERE customer_id=$1) AS items,
 (SELECT count(*)::int FROM order_events e JOIN orders o ON e.order_id=o.id WHERE customer_id=$1) AS events,
 (SELECT count(*)::int FROM idempotency_keys WHERE customer_id=$1) AS keys
 FROM orders WHERE customer_id=$1`,
        [customer.id],
      )
    ).rows[0];
  const expected = { orders: 1, items: 2, events: 1, keys: 1 };
  assert.deepEqual(await counts(), expected);
  await db.query(
    "ALTER TABLE idempotency_keys ADD CONSTRAINT fail_save CHECK(key <> 'rollback') NOT VALID",
  );
  try {
    assert.equal((await create('rollback')).statusCode, 500);
  } finally {
    await db.query('ALTER TABLE idempotency_keys DROP CONSTRAINT fail_save');
  }
  assert.deepEqual(await counts(), expected);
  console.log('PASS: order creation, replay, conflict, isolation, rollback');
  const read = (actor, orderId = id) => request(actor, base + '/' + orderId);
  for (const actor of [customer, kitchen, admin])
    assert.deepEqual((await read(actor)).json(), order);
  for (const actor of [other, second, rider])
    assert.equal((await read(actor)).statusCode, 403);
  assert.equal((await read(null)).statusCode, 401);
  assert.equal((await read(customer, 'oops')).statusCode, 400);
  assert.equal((await read(customer, randomUUID())).statusCode, 404);
  const fixture = distinct.json().id;
  const change = (actor, status, orderId = id) =>
    request(actor, base + '/' + orderId + '/status', { status });
  const pay = async (orderId) => {
    assert.equal((await deliver(app, success(orderId))).statusCode, 200);
  };
  await pay(fixture);
  for (const status of ['ACCEPTED', 'READY'])
    assert.equal((await change(kitchen, status, fixture)).statusCode, 200);
  const offer = async (orderId, slot = 1) =>
    db.query(
      'INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ($1,$2,$3)',
      [orderId, rider.id, slot],
    );
  const assign = async (orderId) =>
    db.query(
      "UPDATE dispatch_offers SET status='ACCEPTED',accepted_at=clock_timestamp() WHERE order_id=$1 AND status='PENDING'",
      [orderId],
    );
  await offer(fixture);
  assert.equal((await read(rider, fixture)).statusCode, 403);
  await assign(fixture);
  assert.equal((await read(rider, fixture)).json().status, 'READY');
  assert.equal((await read(spare, fixture)).statusCode, 403);
  console.log('PASS: read permissions, assignment, invalid and missing IDs');
  const history = async (orderId) =>
    (
      await db.query(
        'SELECT previous_status,status,actor_id FROM order_events WHERE order_id=$1 ORDER BY id',
        [orderId],
      )
    ).rows;
  const jobs = async (orderId) =>
    (
      await db.query(
        "SELECT id FROM dispatch_jobs WHERE order_id=$1 AND kind='DISPATCH'",
        [orderId],
      )
    ).rowCount;
  const closed = async (orderId, status) =>
    assert.equal(
      (
        await db.query(
          'SELECT id FROM dispatch_offers WHERE order_id=$1 AND status=$2 AND closed_at IS NOT NULL',
          [orderId, status],
        )
      ).rowCount,
      1,
    );
  assert.equal((await change(kitchen, 'ACCEPTED')).statusCode, 409);
  assert.equal((await change(second, 'ACCEPTED')).statusCode, 403);
  assert.equal((await change(other, 'CANCELLED')).statusCode, 403);
  assert.equal((await change(customer, 'ACCEPTED')).statusCode, 403);
  assert.equal((await change(kitchen, 'INVALID')).statusCode, 400);
  assert.equal((await change(kitchen, 'READY')).statusCode, 409);
  assert.equal((await history(id)).length, 1);
  await pay(id);
  assert.equal((await change(kitchen, 'ACCEPTED')).statusCode, 200);
  assert.equal((await change(customer, 'CANCELLED')).statusCode, 409);
  await db.query(
    "ALTER TABLE dispatch_jobs ADD CONSTRAINT fail_ready CHECK(kind <> 'DISPATCH') NOT VALID",
  );
  try {
    assert.equal((await change(kitchen, 'READY')).statusCode, 500);
  } finally {
    await db.query('ALTER TABLE dispatch_jobs DROP CONSTRAINT fail_ready');
  }
  assert.equal((await read(customer)).json().status, 'ACCEPTED');
  assert.equal((await history(id)).length, 3);
  assert.equal(await jobs(id), 0);
  assert.equal((await change(kitchen, 'READY')).json().status, 'READY');
  assert.equal(await jobs(id), 1);
  assert.equal((await change(rider, 'PICKED_UP')).statusCode, 403);
  await offer(id, 2);
  assert.equal((await change(rider, 'PICKED_UP')).statusCode, 403);
  await assign(id);
  assert.equal((await change(spare, 'PICKED_UP')).statusCode, 403);
  assert.equal((await change(rider, 'DELIVERED')).statusCode, 409);
  assert.equal((await change(rider, 'PICKED_UP')).statusCode, 200);
  assert.equal((await change(admin, 'CANCELLED')).statusCode, 409);
  assert.equal((await change(rider, 'DELIVERED')).statusCode, 200);
  assert.equal((await change(kitchen, 'CANCELLED')).statusCode, 409);
  await closed(id, 'COMPLETED');
  assert.deepEqual(
    (await history(id)).map((e) => [e.previous_status, e.status, e.actor_id]),
    [
      [null, 'PLACED', customer.id],
      ['PLACED', 'PLACED', null],
      ['PLACED', 'ACCEPTED', kitchen.id],
      ['ACCEPTED', 'READY', kitchen.id],
      ['READY', 'PICKED_UP', rider.id],
      ['PICKED_UP', 'DELIVERED', rider.id],
    ],
  );
  assert.deepEqual((await create('x')).json(), order);
  assert.equal((await read(customer)).json().status, 'DELIVERED');
  assert.equal((await change(admin, 'CANCELLED', fixture)).statusCode, 200);
  await closed(fixture, 'CANCELLED');
  assert.equal((await read(rider, fixture)).statusCode, 403);
  const fresh = async (key) => {
    const res = await create(key);
    assert.equal(res.statusCode, 201);
    return res.json().id;
  };
  const pending = await fresh('pending');
  await pay(pending);
  for (const status of ['ACCEPTED', 'READY'])
    assert.equal((await change(kitchen, status, pending)).statusCode, 200);
  await offer(pending);
  assert.equal((await change(kitchen, 'CANCELLED', pending)).statusCode, 200);
  await closed(pending, 'CANCELLED');
  const unpaid = await fresh('unpaid');
  assert.equal((await change(customer, 'CANCELLED', unpaid)).statusCode, 200);
  assert.equal((await change(kitchen, 'ACCEPTED', unpaid)).statusCode, 409);
  console.log(
    'PASS: lifecycle, payment gate, ownership, history, atomic READY, slot release and cancellation',
  );
  for (const overrides of [
    { total: 550 },
    { items: [] },
    { delivery: { ...body.delivery, extra: 0 } },
    { items: [{ ...body.items[0], quantity: 0 }] },
  ])
    assert.equal(
      (await create('invalid', { ...body, ...overrides })).statusCode,
      400,
    );
  assert.equal((await create('bad key')).statusCode, 400);
  assert.equal(
    (
      await request(kitchen, base + '/' + id + '/status', {
        status: 'READY',
        payment_status: 'SUCCEEDED',
      })
    ).statusCode,
    400,
  );
  assert.equal((await change(kitchen, 'READY', randomUUID())).statusCode, 404);
  assert.equal((await change(null, 'READY')).statusCode, 401);
  const before = await counts();
  const retries = await Promise.all(
    Array.from({ length: 10 }, () => create('parallel')),
  );
  for (const result of retries) {
    assert.equal(result.statusCode, 201);
    assert.deepEqual(result.json(), retries[0].json());
  }
  const mixed = await Promise.all([
    create('collision'),
    create('collision', { ...body, delivery: { lat: 10, lng: 70 } }),
  ]);
  const codes = (results) => results.map((res) => res.statusCode).sort();
  assert.deepEqual(codes(mixed), [201, 409]);
  assert.deepEqual(await counts(), {
    orders: before.orders + 2,
    items: before.items + 4,
    events: before.events + 2,
    keys: before.keys + 2,
  });
  const competing = retries[0].json().id;
  await pay(competing);
  const decisions = await Promise.all([
    change(customer, 'CANCELLED', competing),
    change(kitchen, 'ACCEPTED', competing),
  ]);
  assert.deepEqual(codes(decisions), [200, 409]);
  assert.equal((await history(competing)).length, 3);
  assert.equal(
    (await read(customer, competing)).json().status,
    decisions.find((res) => res.statusCode === 200).json().status,
  );
  const readyId = await fresh('parallel-ready');
  await pay(readyId);
  assert.equal((await change(kitchen, 'ACCEPTED', readyId)).statusCode, 200);
  assert.deepEqual(
    codes(
      await Promise.all(
        Array.from({ length: 5 }, () => change(kitchen, 'READY', readyId)),
      ),
    ),
    [200, 409, 409, 409, 409],
  );
  assert.equal(await jobs(readyId), 1);
  assert.equal((await history(readyId)).length, 4);
  await offer(readyId);
  await assign(readyId);
  const race = await Promise.all([
    change(kitchen, 'CANCELLED', readyId),
    change(rider, 'PICKED_UP', readyId),
  ]);
  const cancelled = race[0].statusCode === 200;
  assert.deepEqual(
    race.map((res) => res.statusCode),
    cancelled ? [200, 403] : [409, 200],
  );
  assert.equal((await history(readyId)).length, 5);
  if (!cancelled)
    assert.equal((await change(rider, 'DELIVERED', readyId)).statusCode, 200);
  await closed(readyId, cancelled ? 'CANCELLED' : 'COMPLETED');
  console.log(
    'PASS: invalid HTTP requests, concurrent retries, mismatches, cancellation, acceptance, READY and pickup races',
  );
  const spec = (await app.inject({ url: '/docs-json' })).json();
  const post = spec.paths[base].post;
  const get = spec.paths[base + '/{id}'].get;
  const update = spec.paths[base + '/{id}/status'].post;
  for (const op of [post, get, update]) {
    assert.deepEqual(op.security, [{ bearer: [] }]);
    assert.equal(
      op.responses[op === post ? '201' : '200'].content['application/json']
        .schema.$ref,
      '#/components/schemas/OrderResponse',
    );
    for (const code of [400, 401, 403, 404]) assert.ok(op.responses[code]);
  }
  assert.ok(
    post.parameters.some(
      (p) => p.name === 'Idempotency-Key' && p.in === 'header' && p.required,
    ),
  );
  for (const [op, model] of [
    [post, 'CreateOrder'],
    [update, 'StatusRequest'],
  ]) {
    assert.ok(op.responses[409]);
    assert.equal(
      op.requestBody.content['application/json'].schema.$ref,
      '#/components/schemas/' + model,
    );
  }
  const schemas = spec.components.schemas;
  assert.deepEqual(
    schemas.CreateOrder.required.sort(),
    Object.keys(body).sort(),
  );
  assert.deepEqual(
    schemas.LineItem.required.sort(),
    Object.keys(body.items[0]).sort(),
  );
  assert.deepEqual(
    schemas.OrderResponse.required.sort(),
    Object.keys(order).sort(),
  );
  assert.deepEqual(schemas.StatusRequest.properties.status.enum, [
    'PLACED',
    'ACCEPTED',
    'READY',
    'PICKED_UP',
    'DELIVERED',
    'CANCELLED',
  ]);
  console.log(
    'PASS: order OpenAPI security, key, bodies, status values and responses',
  );
  await checkPayments(app, db, {
    fresh,
    accept: (orderId) => change(kitchen, 'ACCEPTED', orderId),
    cancel: (orderId) => change(customer, 'CANCELLED', orderId),
  });
}
