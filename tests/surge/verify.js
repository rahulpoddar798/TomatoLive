import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { createApp } from '../../dist/app.js';
import { Tokens } from '../../dist/auth/tokens.js';
import { Database } from '../../dist/database/database.js';
import { Dispatcher } from '../../dist/dispatch/dispatch.js';
import { zoneCounts } from '../../dist/dispatch/surge.js';
import { deliver, success } from '../payments/http.js';

export async function checkSurge(databaseUrl, db) {
  const rows = async (query, ...params) => (await db.query(query, params)).rows;
  const [{ name }] = await rows('SELECT current_database() AS name');
  assert.match(name, /^tomato_check_[a-f0-9]{32}$/);
  assert.equal(new globalThis.URL(databaseUrl).pathname, '/' + name);
  Object.assign(process.env, {
    ENABLE_EVAL: 'true',
    ENABLE_BATCHING: 'true',
    BATCH_MAX_DETOUR_SECONDS: '300',
    ETA_HANDOFF_MINUTES: '1',
    ENABLE_SURGE: 'false',
    DISPATCH_RADIUS_METERS: '5000',
    SURGE_MIN_WAITING: '3',
    SURGE_RADIUS_METERS: '8000',
    SURGE_RETRY_CAP_SECONDS: '5',
  });
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    const database = app.get(Database);
    const off = new Dispatcher(database);
    process.env.ENABLE_SURGE = 'true';
    const on = new Dispatcher(database);
    const call = async (url, actor, payload, expected = 200, headers = {}) => {
      const res = await app.inject({
        url: '/api/' + url,
        method: payload === undefined ? 'GET' : 'POST',
        headers: {
          ...(actor && { authorization: 'Bearer ' + actor.token }),
          'idempotency-key': randomUUID(),
          ...headers,
        },
        ...(payload && { payload }),
      });
      assert.equal(
        res.statusCode,
        expected,
        url + ' returned ' + res.statusCode,
      );
      return res.json();
    };
    const {
      riders: [a, b, c],
      restaurants: [home, near, far],
      customers: [owner],
    } = await call('eval/actors', null, {
      riders: 3,
      restaurants: 3,
      customers: 1,
      near: { lat: 12, lng: 77 },
      rider_capacity: 2,
    });
    for (const [restaurant, distance] of [
      [home, 0],
      [near, 4500],
      [far, 5100],
    ])
      await rows(
        'UPDATE restaurants SET pickup=ST_Project(ST_SetSRID(ST_MakePoint(77,12),4326)::geography,$1::float8,0)::geometry WHERE id=$2',
        distance,
        restaurant.id,
      );
    const move = (rider, meters, age = 0) =>
      rows(
        `UPDATE rider_locations SET
      position=ST_Project((SELECT pickup FROM restaurants WHERE id=$1)::geography,$2::float8,0)::geometry,
      last_seen_at=clock_timestamp()-$3::int*interval '1 second' WHERE rider_id=$4`,
        home.id,
        meters,
        age,
        rider.id,
      );
    const change = (id, status, actor = home) =>
      call('orders/' + id + '/status', actor, { status });
    const ready = async (restaurant = home) => {
      const { id } = await call(
        'orders',
        owner,
        {
          restaurant_id: restaurant.id,
          delivery: { lat: 12.01, lng: 77 },
          items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
        },
        201,
      );
      assert.equal((await deliver(app, success(id))).statusCode, 200);
      await change(id, 'ACCEPTED', restaurant);
      await change(id, 'READY', restaurant);
      return id;
    };
    const setup = async (count = 3) => {
      // This verifier owns a freshly migrated, disposable database.
      await rows('TRUNCATE orders CASCADE');
      for (const rider of [a, b, c]) await move(rider, 9000);
      const ids = [];
      for (let i = 0; i < count; i++) ids.push(await ready());
      return ids;
    };
    const counts = () =>
      database.db.transaction((tx) => zoneCounts(tx, home.id, 5000));
    const offers = () =>
      rows(`SELECT id,order_id,rider_id,surge,radius_meters::int AS radius,
      expires_at=offered_at+interval '30 seconds' AS exact FROM dispatch_offers WHERE status='PENDING' ORDER BY offered_at`);
    const schedule = async (id) => {
      await rows(
        `UPDATE dispatch_jobs SET run_at=CASE WHEN order_id=$1 AND kind='DISPATCH'
         THEN clock_timestamp() ELSE clock_timestamp()+interval '1 hour' END`,
        id,
      );
    };
    const step = async (id, dispatcher = on) => {
      await schedule(id);
      assert.equal(await dispatcher.processOne(), true);
    };
    const answer = (
      rider,
      offer,
      action = 'accept',
      code = 200,
      headers = {},
    ) =>
      call(
        'riders/' + rider.id + '/offers/' + offer.id + '/' + action,
        rider,
        null,
        code,
        headers,
      );
    const retry = async (id) => {
      const [job] = await rows(
        `SELECT round(extract(epoch FROM run_at-created_at))::int AS delay
       FROM dispatch_jobs WHERE kind='DISPATCH' AND order_id=$1`,
        id,
      );
      return job?.delay;
    };

    const admin = {
      token: await app.get(Tokens).issue({ id: randomUUID(), role: 'ADMIN' }),
    };
    const stats = async (offered, accepted, pending, expired) => {
      const { surge } = await call('admin/metrics', admin);
      assert.deepEqual(surge, { offered, accepted, pending, expired });
    };
    const [first] = await setup(1);
    await ready(near);
    await ready(far);
    await move(a, 5000);
    await move(b, 400, 60);
    await move(c, 6000);
    assert.deepEqual(await counts(), { waiting: 2, free: 2 });
    await ready();
    await ready();
    assert.deepEqual(await counts(), { waiting: 4, free: 2 });
    await step(first);
    const [local] = await offers();
    assert.equal(local.rider_id, a.id);
    assert.equal(local.surge, false);
    assert.equal(local.radius, 5000);
    assert.deepEqual(await counts(), { waiting: 3, free: 1 });
    await answer(a, local);
    await stats(0, 0, 0, 0);
    assert.deepEqual(await counts(), { waiting: 3, free: 1 });
    console.log(
      'PASS: nearby kitchens, exact boundary, stale rider, multi-slot supply, local first and active exclusions',
    );

    const [target, second] = await setup();
    await move(a, 6700);
    await move(b, 6000);
    await step(target, off);
    assert.deepEqual(await offers(), []);
    assert.equal(await retry(target), 2);
    await step(target);
    const [expanded] = await offers();
    assert.equal(expanded.rider_id, b.id);
    assert.equal(expanded.radius, 8000);
    assert.ok(expanded.surge && expanded.exact);
    await call('admin/metrics', null, undefined, 401);
    for (const actor of [owner, home, b])
      await call('admin/metrics', actor, undefined, 403);
    await stats(1, 0, 1, 0);
    const offer = { offer_id: expanded.id, order_id: target };
    assert.deepEqual(await call('riders/' + b.id + '/offers', b), {
      offers: [offer],
    });
    await step(second);
    assert.equal((await offers()).length, 1);
    assert.equal(await retry(second), 2);
    await move(b, 8000);
    assert.deepEqual(await answer(b, expanded), {
      ...offer,
      status: 'ACCEPTED',
    });
    await stats(1, 1, 0, 0);
    await rows(
      "UPDATE dispatch_offers SET offered_at=offered_at-interval '16 minutes',expires_at=expires_at-interval '16 minutes',accepted_at=accepted_at-interval '16 minutes'",
    );
    await stats(0, 0, 0, 0);
    console.log(
      'PASS: admin-only aggregate surge metrics exclude local offers and older windows',
    );
    console.log(
      'PASS: identical shortage off/on, nearest expanded rider, pressure clears, exact saved limit and public contracts',
    );

    const [waiting, drop] = await setup();
    await move(a, 8001);
    for (const delay of [2, 4, 5, 5]) {
      await step(waiting);
      assert.equal(await retry(waiting), delay);
    }
    await change(drop, 'CANCELLED');
    await move(a, 6000);
    await step(waiting);
    assert.deepEqual(await offers(), []);
    assert.equal(await retry(waiting), 15);
    console.log(
      'PASS: expansion cap, bounded retry and immediate return to normal policy after cancellation',
    );

    for (const reason of ['motion', 'silent', 'expired']) {
      const [id] = await setup();
      await move(a, 6000);
      await step(id);
      const [pending] = await offers();
      if (reason === 'expired')
        await rows(
          `UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '31 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`,
          pending.id,
        );
      else
        await move(
          a,
          reason === 'motion' ? 8100 : 6000,
          reason === 'silent' ? 60 : 0,
        );
      if (reason === 'expired') await stats(1, 0, 0, 1);
      await answer(a, pending, 'accept', 409);
      if (reason === 'expired') await stats(1, 0, 0, 1);
      assert.equal(
        (
          await rows(
            'SELECT status FROM dispatch_offers WHERE id=$1',
            pending.id,
          )
        )[0].status,
        reason === 'expired' ? 'EXPIRED' : 'CANCELLED',
      );
      assert.equal(await retry(id), 0);
      if (reason === 'expired') {
        await step(id);
        assert.deepEqual(await offers(), []);
        await move(b, 7200);
        await step(id);
        assert.equal((await offers())[0].rider_id, b.id);
      }
    }
    console.log(
      'PASS: stale, out-of-range and expired surge answers release and requeue, cooldown still applies',
    );

    const [rejected] = await setup();
    await move(a, 6100);
    await move(b, 6600);
    await step(rejected);
    await answer(a, (await offers())[0], 'reject');
    await step(rejected);
    assert.equal((await offers())[0].rider_id, b.id);
    await answer(b, (await offers())[0], 'reject');
    await step(rejected);
    assert.deepEqual(await offers(), []);
    console.log('PASS: expanded search respects rejection history');

    const [legacy] = await setup(1);
    await move(a, 4500);
    await step(legacy);
    const [old] = await offers();
    await rows(
      'UPDATE dispatch_offers SET radius_meters=NULL WHERE id=$1',
      old.id,
    );
    await move(a, 5100);
    await answer(a, old, 'accept', 409);
    await assert.rejects(
      rows('UPDATE dispatch_offers SET surge=true WHERE id=$1', old.id),
      { code: '23514' },
    );
    await assert.rejects(
      rows('UPDATE dispatch_offers SET radius_meters=0 WHERE id=$1', old.id),
      { code: '23514' },
    );
    console.log(
      'PASS: legacy offer uses normal radius and invalid saved limits fail database checks',
    );

    const race = await setup(6);
    await move(a, 6500);
    await rows(
      "ALTER TABLE dispatch_jobs ADD CONSTRAINT fail_expiry CHECK(kind<>'EXPIRE_OFFER') NOT VALID",
    );
    try {
      await assert.rejects(
        on.processOne(),
        (e) => e.cause?.constraint === 'fail_expiry',
      );
      assert.deepEqual(await offers(), []);
      await stats(0, 0, 0, 0);
      assert.equal(
        (await rows('SELECT id FROM dispatch_jobs')).length,
        race.length,
      );
    } finally {
      await rows('ALTER TABLE dispatch_jobs DROP CONSTRAINT fail_expiry');
    }
    await rows(
      "INSERT INTO dispatch_jobs(kind,order_id) VALUES ('DISPATCH',$1)",
      race[0],
    );
    await Promise.all(race.map(() => on.processOne()));
    const winners = await offers();
    assert.equal(winners.length, 2);
    assert.equal(new Set(winners.map((o) => o.order_id)).size, 2);
    assert.ok(winners.every((o) => o.surge && o.rider_id === a.id));
    await Promise.all(
      winners.map((o) =>
        answer(a, o, 'accept', 200, { 'X-Allow-Batching': 'true' }),
      ),
    );
    await stats(2, 2, 0, 0);
    assert.deepEqual(await counts(), { waiting: 4, free: 0 });
    assert.equal((await rows('SELECT * FROM delivery_batches')).length, 1);
    console.log(
      'PASS: failed expiry rolls back, parallel dispatch preserves capacity and unique orders, two surge accepts can batch',
    );
  } finally {
    await app.close();
  }
}
