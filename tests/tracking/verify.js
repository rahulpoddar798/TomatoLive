import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../dist/app.js';
import { Snapshots } from '../../dist/tracking/snapshot.js';
import { Database } from '../../dist/database/database.js';
import { Dispatcher } from '../../dist/dispatch/dispatch.js';
import { Signals } from '../../dist/tracking/signals.js';
import { until } from '../dispatch/worker.js';
import { streamClient, shortSession } from './stream.js';
import { TrackingController } from '../../dist/tracking/tracking.controller.js';
import { remaining, settings } from '../../dist/tracking/eta.js';
import { deliver, success } from '../payments/http.js';

export async function checkTracking(databaseUrl, db) {
  const config = settings({});
  assert.equal(remaining(config, 'ACCEPTED', null, 1000, 61000), 60);
  assert.equal(remaining(config, 'READY', 1000, 0, null), 360);
  assert.equal(remaining(config, 'PICKED_UP', 1000, 0, null), 240);
  assert.equal(
    remaining(settings({ ETA_SPEED_KMH: '10' }), 'PICKED_UP', 1000, 0, null),
    420,
  );
  assert.throws(() => settings({ ETA_SPEED_KMH: '0' }));
  assert.throws(() => settings({ ETA_PREP_MINUTES: '-1' }));
  for (const status of [
    'PLACED',
    'READY',
    'PICKED_UP',
    'DELIVERED',
    'CANCELLED',
  ])
    assert.equal(remaining(config, status, null, 0, null), null);
  process.env.ENABLE_EVAL = 'true';
  Object.assign(process.env, {
    ETA_PREP_MINUTES: '15',
    ETA_SPEED_KMH: '20',
    ETA_PICKUP_MINUTES: '2',
    ETA_HANDOFF_MINUTES: '1',
  });
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    const post = async (url, user, payload, code = 200) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/' + url,
        headers: {
          'idempotency-key': randomUUID(),
          ...(user ? { authorization: 'Bearer ' + user.token } : {}),
        },
        payload,
      });
      assert.equal(res.statusCode, code, url);
      return res.json();
    };
    const near = { lat: 12, lng: 77 };
    const {
      customers: [customer, other],
      restaurants: [kitchen],
      riders: [rider],
    } = await post('eval/actors', null, {
      customers: 2,
      restaurants: 1,
      riders: 1,
      rider_capacity: 2,
      near,
    });
    const place = async () =>
      (
        await post(
          'orders',
          customer,
          {
            restaurant_id: kitchen.id,
            delivery: { lat: 12.01, lng: 77 },
            items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
          },
          201,
        )
      ).id;
    const pay = async (id) =>
      assert.equal((await deliver(app, success(id))).statusCode, 200);
    const change = (id, status, user = kitchen, code) =>
      post('orders/' + id + '/status', user, { status }, code);
    const id = await place();
    const promise = async () =>
      (
        await db.query(
          `SELECT promised_at,extract(epoch FROM promised_at-statement_timestamp())::float8 AS seconds,
 ceil(ST_Distance(pickup::geography,delivery::geography)*0.18) AS travel FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.id=$1`,
          [id],
        )
      ).rows[0];
    assert.equal((await promise()).promised_at, null);
    await pay(id);
    await change(id, 'ACCEPTED');
    const initial = await promise();
    assert.ok(Math.abs(initial.seconds - 1080 - initial.travel) < 3);
    await change(id, 'ACCEPTED', kitchen, 409);
    await change(id, 'READY');
    assert.deepEqual((await promise()).promised_at, initial.promised_at);
    console.log(
      'PASS: ETA units, configuration, missing data, fixed promise and retry',
    );
    const database = app.get(Database);
    const snapshots = new Snapshots(database);
    const read = (key = id, user = customer) =>
      snapshots.read({ id: user.id, role: 'CUSTOMER' }, key);
    await assert.rejects(read(id, other), { status: 403 });
    await assert.rejects(
      snapshots.read({ id: customer.id, role: 'ADMIN' }, id),
      { status: 403 },
    );
    await assert.rejects(read(randomUUID()), { status: 404 });
    const dispatcher = new Dispatcher(database);
    const ping = (lat) =>
      post('riders/' + rider.id + '/location', rider, { ...near, lat });
    const offer = async (key) => {
      await ping(12);
      assert.equal(await dispatcher.processOne(), true);
      return (
        await db.query(
          "SELECT id FROM dispatch_offers WHERE order_id=$1 AND status='PENDING'",
          [key],
        )
      ).rows[0].id;
    };
    const accept = (key) =>
      post('riders/' + rider.id + '/offers/' + key + '/accept', rider);
    const pending = await offer(id);
    const before = await read();
    assert.equal(before.assigned, false);
    assert.equal(before.location, null);
    assert.equal(before.eta_seconds, null);
    await accept(pending);
    const assigned = await read();
    assert.equal(assigned.assigned, true);
    assert.equal(assigned.location.lat, 12);
    assert.equal(assigned.location.lng, 77);
    assert.ok(assigned.eta_seconds >= 180);
    const stale = () =>
      db.query(
        "UPDATE rider_locations SET last_seen_at=clock_timestamp()-interval '60 seconds' WHERE rider_id=$1",
        [rider.id],
      );
    await stale();
    assert.equal((await read()).location, null);
    assert.equal((await read()).eta_at, null);
    await ping(12);
    await change(id, 'PICKED_UP', rider);
    const pickup = await read();
    await ping(12.01);
    assert.ok(pickup.eta_seconds > (await read()).eta_seconds);
    assert.equal((await read()).eta_seconds, 60);
    await change(id, 'DELIVERED', rider);
    const done = await read();
    assert.equal(done.location, null);
    assert.equal(done.assigned, false);
    assert.equal(done.eta_at, null);
    assert.equal(done.promised_at, initial.promised_at.toISOString());
    console.log(
      'PASS: owner, assignment, stale cutoff, pickup, motion and terminal privacy',
    );
    const signals = new Signals(database);
    try {
      const key = await place();
      let updates = 0,
        wrong = 0;
      const unsubscribe = await signals.subscribe(key, () => updates++);
      const stop = await signals.subscribe(id, () => wrong++);
      await db.query('BEGIN');
      await db.query("SELECT pg_notify('tomato_tracking',$1)", [key]);
      await db.query('ROLLBACK');
      await pay(key);
      await change(key, 'ACCEPTED');
      await until(() => updates === 1);
      await change(key, 'READY');
      const pendingId = await offer(key);
      await until(() => updates === 2);
      await accept(pendingId);
      await until(() => updates === 3);
      await ping(12.005);
      await until(() => updates === 4);
      assert.equal(wrong, 0);
      stop();
      const killed = await db.query(
        "SELECT pg_terminate_backend(pid) AS killed FROM pg_stat_activity WHERE datname=current_database() AND datname LIKE 'tomato_check_%' AND application_name='tomato_tracking'",
      );
      assert.deepEqual(killed.rows, [{ killed: true }]);
      await until(() => updates === 5);
      await change(key, 'CANCELLED');
      await until(() => updates === 6);
      unsubscribe();
      assert.equal((await read(key)).location, null);
      console.log(
        'PASS: signals after commit, routing, rollback and listener reconnect',
      );
    } finally {
      await signals.onModuleDestroy();
    }
    await app.listen(0, '127.0.0.1');
    const open = streamClient(await app.getUrl());
    const live = await place();
    const controller = app.get(TrackingController);
    await open(live, null, 401);
    await open(live, other, 403);
    await open(live, rider, 403);
    await open(randomUUID(), customer, 404);
    await open('bad', customer, 400);
    assert.equal(controller.streams.size, 0);
    const session = await open(live, await shortSession(customer.id));
    assert.equal((await session.next()).status, 'PLACED');
    assert.equal(await session.next(), null);
    assert.equal(controller.streams.size, 0);
    const stream = await open(live, customer);
    assert.equal((await stream.next()).eta_at, null);
    await pay(live);
    await change(live, 'ACCEPTED');
    const accepted = await stream.next();
    assert.equal(accepted.status, 'ACCEPTED');
    assert.ok(accepted.eta_at);
    await change(live, 'READY');
    assert.equal((await stream.next()).eta_at, null);
    await accept(await offer(live));
    assert.ok((await stream.next()).assigned);
    await change(live, 'PICKED_UP', rider);
    const start = await stream.next();
    assert.equal(start.status, 'PICKED_UP');
    const sent = Date.now();
    await ping(12.009);
    const moved = await stream.next();
    assert.equal(moved.location.lat, 12.009);
    assert.ok(moved.eta_seconds < start.eta_seconds);
    console.log(
      'PASS: authenticated SSE, expiry, assignment, movement and ETA. Ping to read ms',
      Date.now() - sent,
    );
    stream.abort();
    await until(() => controller.streams.size === 0);
    await db.query(
      "UPDATE rider_locations SET last_seen_at=clock_timestamp()-interval '58 seconds' WHERE rider_id=$1",
      [rider.id],
    );
    const resumed = await open(live, customer);
    assert.equal((await resumed.next()).location.lat, 12.009);
    assert.equal((await resumed.next()).location, null);
    assert.equal(await resumed.next(), 'heartbeat');
    assert.equal((await resumed.next()).eta_seconds, null);
    await ping(12.01);
    assert.equal((await resumed.next()).eta_seconds, 60);
    await change(live, 'DELIVERED', rider);
    const terminal = await resumed.next();
    assert.equal(terminal.status, 'DELIVERED');
    assert.equal(terminal.location, null);
    assert.equal(await resumed.next(), null);
    const cancelled = await place();
    const cancelStream = await open(cancelled, customer);
    await cancelStream.next();
    await change(cancelled, 'CANCELLED', customer);
    assert.equal((await cancelStream.next()).status, 'CANCELLED');
    assert.equal(await cancelStream.next(), null);
    assert.equal(controller.streams.size, 0);
    assert.equal(app.get(Signals).listeners.size, 0);
    console.log(
      'PASS: reconnect, silent cutoff, heartbeat, terminal redaction and cleanup',
    );
    const race = await place();
    const source = app.get(Snapshots);
    const original = source.read.bind(source);
    let release,
      started = false;
    const hold = new Promise((resolve) => {
      release = resolve;
    });
    source.read = async (...args) => {
      const snapshot = await original(...args);
      started = true;
      await hold;
      return snapshot;
    };
    const opening = open(race, customer);
    try {
      await until(() => started);
      assert.ok(app.get(Signals).listeners.has(race));
      await change(race, 'CANCELLED', customer);
    } finally {
      source.read = original;
      release();
    }
    const raced = await opening;
    assert.equal((await raced.next()).status, 'PLACED');
    assert.equal((await raced.next()).status, 'CANCELLED');
    assert.equal(await raced.next(), null);
    console.log(
      'PASS: a committed change during the initial snapshot is delivered',
    );
    const operation = (await app.inject('/docs-json')).json().paths[
      '/api/orders/{id}/track'
    ].get;
    assert.deepEqual(operation.security, [{ bearer: [] }]);
    const example =
      operation.responses[200].content['text/event-stream'].example;
    assert.deepEqual(
      Object.keys(JSON.parse(example.split('data: ')[1])).sort(),
      Object.keys(done).sort(),
    );
    for (const code of [400, 401, 403, 404, 503])
      assert.ok(operation.responses[code]);
    console.log(
      'PASS: OpenAPI SSE example matches the actual snapshot fields and bearer contract',
    );
  } finally {
    await app.close();
  }
}
