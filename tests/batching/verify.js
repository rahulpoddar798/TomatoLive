import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../dist/app.js';
import { Database } from '../../dist/database/database.js';
import { Dispatcher } from '../../dist/dispatch/dispatch.js';
import { deliver, success } from '../payments/http.js';
import { streamClient } from '../tracking/stream.js';
import { Snapshots } from '../../dist/tracking/snapshot.js';

export async function checkBatching(databaseUrl, db) {
  assert.match(
    (await db.query('select current_database() as name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  Object.assign(process.env, {
    ENABLE_EVAL: 'true',
    ENABLE_BATCHING: 'true',
    BATCH_MAX_DETOUR_SECONDS: '300',
    ETA_SPEED_KMH: '20',
    ETA_HANDOFF_MINUTES: '1',
    ETA_PICKUP_MINUTES: '2',
    DISPATCH_RADIUS_METERS: '5000',
  });
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    const dispatcher = new Dispatcher(app.get(Database));
    const request = async (
      url,
      actor,
      body,
      code = 200,
      server = app,
      headers = {},
    ) => {
      const res = await server.inject({
        url: '/api/' + url,
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(actor && { authorization: 'Bearer ' + actor.token }),
          'idempotency-key': randomUUID(),
          ...headers,
        },
        ...(body && { payload: body }),
      });
      assert.equal(res.statusCode, code, url + ' returned ' + res.statusCode);
      if (code >= 400)
        assert.equal(res.json().error.request_id, res.headers['x-request-id']);
      return res.json();
    };
    let lat = 12;
    async function setup(capacity = 2) {
      // Keep each group outside every earlier group's dispatch radius.
      const near = { lat: lat++, lng: 77 };
      const {
        riders: [rider],
        restaurants: [kitchen, other],
        customers: [owner, second],
      } = await request('eval/actors', null, {
        riders: 1,
        restaurants: 2,
        customers: 2,
        near,
        rider_capacity: capacity,
      });
      const point = (offset) => ({ ...near, lng: near.lng + offset });
      await db.query(
        'UPDATE restaurants SET pickup=ST_SetSRID(ST_MakePoint($1,$2),4326) WHERE id IN ($3,$4)',
        [near.lng, near.lat, kitchen.id, other.id],
      );
      const ping = (offset = 0) =>
        request('riders/' + rider.id + '/location', rider, point(offset));
      await ping();
      const change = (id, status, code = 200, actor = rider) =>
        request('orders/' + id + '/status', actor, { status }, code);
      const base = 'riders/' + rider.id + '/offers';
      const make = async (offset, who = owner, restaurant = kitchen) => {
        const { id } = await request(
          'orders',
          who,
          {
            restaurant_id: restaurant.id,
            delivery: point(offset),
            items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
          },
          201,
        );
        assert.equal((await deliver(app, success(id))).statusCode, 200);
        await change(id, 'ACCEPTED', 200, restaurant);
        await change(id, 'READY', 200, restaurant);
        for (let step = 0; step < 20; step++) {
          assert.equal(await dispatcher.processOne(), true);
          const list = await request(base, rider);
          assert.deepEqual(Object.keys(list), ['offers']);
          const offer = list.offers.find((o) => o.order_id === id);
          if (!offer) continue;
          assert.deepEqual(Object.keys(offer).sort(), ['offer_id', 'order_id']);
          const accept = async (
            code = 200,
            server = app,
            headers = { 'x-allow-batching': 'true' },
          ) => {
            const result = await request(
              base + '/' + offer.offer_id + '/accept',
              rider,
              null,
              code,
              server,
              headers,
            );
            if (code === 200)
              assert.deepEqual(result, { ...offer, status: 'ACCEPTED' });
          };
          return { id, accept, offerId: offer.offer_id };
        }
        assert.fail('Expected pending offer');
      };
      const pair = async () =>
        (
          await db.query(
            'SELECT first_order,second_order FROM delivery_batches WHERE rider_id=$1',
            [rider.id],
          )
        ).rows[0];
      return { make, rider, kitchen, other, owner, second, change, pair, ping };
    }

    const optIn = await setup();
    for (const headers of [{}, { 'x-allow-batching': 'false' }]) {
      const one = await optIn.make(0.001);
      const two = await optIn.make(0.002, optIn.second);
      await one.accept(200, app, {});
      await two.accept(200, app, headers);
      assert.equal(await optIn.pair(), undefined);
      // A standard client may deliver the farther order before the other pickup.
      for (const order of [two, one]) {
        await optIn.change(order.id, 'PICKED_UP');
        await optIn.change(order.id, 'DELIVERED');
      }
    }
    console.log(
      'PASS: absent and false opt-in allow independent out-of-order deliveries',
    );

    const held = await optIn.make(0.001);
    const next = await optIn.make(0.002, optIn.second);
    await held.accept(200, app, {});
    for (const value of ['yes', '', 'true, true', 'false, true']) {
      await next.accept(400, app, { 'x-allow-batching': value });
      assert.equal(await optIn.pair(), undefined);
    }
    await next.accept(200, app, { 'X-Allow-Batching': 'true' });
    assert.deepEqual(await optIn.pair(), {
      first_order: held.id,
      second_order: next.id,
    });
    console.log(
      'PASS: malformed opt-in preserves pending offer, second acceptance may opt in',
    );

    const concurrent = await setup(3);
    const three = [0.001, 0.002, 0.003];
    const orders = [];
    for (const offset of three) orders.push(await concurrent.make(offset));
    await Promise.all(orders.map((o) => o.accept()));
    const pair = await concurrent.pair();
    assert.ok(
      pair &&
        orders.findIndex((o) => o.id === pair.first_order) <
          orders.findIndex((o) => o.id === pair.second_order),
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(distinct slot_no)::int AS n FROM dispatch_offers WHERE rider_id=$1 AND status='ACCEPTED'",
          [concurrent.rider.id],
        )
      ).rows[0].n,
      3,
    );
    await orders[0].accept(409);
    assert.deepEqual(await concurrent.pair(), pair);
    console.log(
      'PASS: parallel accepts form one ordered pair, preserve all three slots and reject duplicates',
    );

    const rollback = await setup();
    const first = await rollback.make(0.001),
      second = await rollback.make(0.002);
    await first.accept();
    await db.query(
      'ALTER TABLE delivery_batches ADD CONSTRAINT test_reject_pair CHECK (false) NOT VALID',
    );
    try {
      await second.accept(500);
    } finally {
      await db.query(
        'ALTER TABLE delivery_batches DROP CONSTRAINT test_reject_pair',
      );
    }
    assert.equal(await rollback.pair(), undefined);
    assert.equal(
      (
        await db.query('SELECT status FROM dispatch_offers WHERE id=$1', [
          second.offerId,
        ])
      ).rows[0].status,
      'PENDING',
    );
    await second.accept();
    assert.deepEqual(await rollback.pair(), {
      first_order: first.id,
      second_order: second.id,
    });
    console.log(
      'PASS: forced pair insertion failure rolls back acceptance and allows retry',
    );

    for (const reason of [
      'restaurant',
      'distance',
      'started',
      'disabled',
      'expired',
    ]) {
      const f = await setup();
      const a = await f.make(reason === 'distance' ? -0.04 : 0.001);
      const b = await f.make(
        reason === 'distance' ? 0.04 : 0.002,
        f.second,
        reason === 'restaurant' ? f.other : f.kitchen,
      );
      await a.accept();
      if (reason === 'started') await f.change(a.id, 'PICKED_UP');
      if (reason === 'expired') {
        await db.query(
          "UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '31s',expires_at=clock_timestamp()-interval '1s' WHERE id=$1",
          [b.offerId],
        );
        await b.accept(409);
      } else if (reason === 'disabled') {
        process.env.ENABLE_BATCHING = 'false';
        const off = await createApp({ databaseUrl, port: 0 });
        try {
          await off.init();
          await b.accept(200, off);
        } finally {
          await off.close();
          process.env.ENABLE_BATCHING = 'true';
        }
      } else await b.accept();
      assert.equal(await f.pair(), undefined, reason);
    }
    console.log(
      'PASS: no pair for separate kitchens, excessive detour, picked-up order, disabled flag or expired offer',
    );

    const race = await setup();
    const a = await race.make(0.001),
      b = await race.make(0.002);
    await a.accept();
    await Promise.all([race.change(a.id, 'PICKED_UP'), b.accept()]);
    const result = await race.pair();
    if (result)
      assert.deepEqual(result, { first_order: a.id, second_order: b.id });
    assert.equal(
      (await db.query('SELECT status FROM orders WHERE id=$1', [a.id])).rows[0]
        .status,
      'PICKED_UP',
    );
    console.log(
      'PASS: concurrent pickup and second acceptance leave a consistent assignment',
    );

    const live = await setup();
    const near = await live.make(0.001),
      far = await live.make(0.003, live.second);
    const path = 'riders/' + live.rider.id + '/route';
    const route = (server = app) =>
      request(path, live.rider, undefined, 200, server);
    await request(path, null, undefined, 401);
    await request(path, concurrent.rider, undefined, 403);
    await request(path, live.owner, undefined, 403);
    assert.deepEqual(await route(), { batch: null });
    await far.accept();
    await app.listen(0, '127.0.0.1');
    const spec = (await app.inject('/docs-json')).json();
    const operation = spec.paths['/api/riders/{id}/route'].get;
    assert.deepEqual(operation.security, [{ bearer: [] }]);
    assert.ok(operation.responses[429]);
    assert.equal(
      operation.responses[200].content['application/json'].schema.properties
        .batch.nullable,
      true,
    );
    const open = streamClient(await app.getUrl());
    const last = await open(far.id, live.second);
    let firstStream;
    try {
      const direct = await last.next();
      assert.equal(direct.status, 'READY');
      await near.accept();
      const paired = await last.next();
      assert.equal(paired.eta_seconds, direct.eta_seconds + 60);
      assert.equal(paired.promised_at, direct.promised_at);
      assert.deepEqual(Object.keys(paired).sort(), [
        'assigned',
        'eta_at',
        'eta_seconds',
        'location',
        'observed_at',
        'order_id',
        'promised_at',
        'status',
      ]);
      assert.ok(!JSON.stringify(paired).includes(near.id));
      const ids = [near.id, far.id];
      assert.deepEqual(await route(), {
        batch: { pickup_order_ids: ids, delivery_order_ids: ids },
      });
      firstStream = await open(near.id, live.owner);
      const original = await firstStream.next();
      assert.ok(
        original.eta_seconds > 180 && original.eta_seconds < paired.eta_seconds,
      );
      await live.change(near.id, 'PICKED_UP');
      assert.equal(
        (await firstStream.next()).eta_seconds,
        original.eta_seconds,
      );
      assert.equal((await last.next()).eta_seconds, paired.eta_seconds);
      await live.change(near.id, 'DELIVERED', 409);
      assert.deepEqual((await route()).batch.pickup_order_ids, [far.id]);
      await live.change(far.id, 'PICKED_UP');
      assert.equal(
        (await firstStream.next()).eta_seconds,
        original.eta_seconds - 120,
      );
      assert.equal((await last.next()).eta_seconds, paired.eta_seconds - 120);
      await live.change(far.id.toUpperCase(), 'DELIVERED', 409);
      assert.deepEqual((await route()).batch.delivery_order_ids, ids);
      console.log(
        'PASS: owning rider only, both pickups, ordered drop-offs and separate customer ETA updates',
      );

      process.env.ENABLE_BATCHING = 'false';
      const restarted = await createApp({ databaseUrl, port: 0 });
      try {
        await restarted.init();
        assert.deepEqual(
          (await route(restarted)).batch.delivery_order_ids,
          ids,
        );
        await request(
          'orders/' + far.id + '/status',
          live.rider,
          { status: 'DELIVERED' },
          409,
          restarted,
        );
      } finally {
        await restarted.close();
        process.env.ENABLE_BATCHING = 'true';
      }
      await db.query(
        "UPDATE rider_locations SET last_seen_at=statement_timestamp()-interval '61 seconds' WHERE rider_id=$1",
        [live.rider.id],
      );
      for (const [actor, order] of [
        [live.owner, near],
        [live.second, far],
      ]) {
        const stale = await app
          .get(Snapshots)
          .read({ role: 'CUSTOMER', id: actor.id }, order.id);
        assert.equal(stale.eta_seconds, null);
        assert.equal(stale.location, null);
      }
      await live.ping(0.001);
      assert.equal((await firstStream.next()).eta_seconds, 60);
      const atFirst = await last.next();
      assert.ok(atFirst.eta_seconds > 120);
      await live.change(near.id, 'DELIVERED');
      const terminal = await firstStream.next();
      assert.equal(terminal.status, 'DELIVERED');
      assert.equal(terminal.location, null);
      assert.equal(terminal.promised_at, original.promised_at);
      assert.equal(await firstStream.next(), null);
      assert.deepEqual(await route(), { batch: null });
      const remaining = await last.next();
      assert.equal(remaining.eta_seconds, atFirst.eta_seconds - 60);
      assert.equal(remaining.promised_at, direct.promised_at);
      assert.equal(remaining.assigned, true);
      await live.change(far.id, 'DELIVERED');
      assert.equal((await last.next()).status, 'DELIVERED');
      assert.equal(await last.next(), null);
      console.log(
        'PASS: persisted route after disabling new batches, stale GPS, first delivery, remaining ETA and SSE closure',
      );
    } finally {
      firstStream?.abort();
      last.abort();
    }

    for (const cancelFirst of [true, false]) {
      const f = await setup();
      const x = await f.make(0.001),
        y = await f.make(0.002, f.second);
      await Promise.all([x.accept(), y.accept()]);
      const [keep, cancel] = cancelFirst ? [y, x] : [x, y];
      await f.change(keep.id, 'PICKED_UP');
      const survivor = await open(keep.id, cancelFirst ? f.second : f.owner);
      try {
        const before = await survivor.next();
        await f.change(cancel.id, 'CANCELLED', 200, f.kitchen);
        const after = await survivor.next();
        assert.equal(after.status, 'PICKED_UP');
        assert.equal(after.promised_at, before.promised_at);
        assert.equal(
          before.eta_seconds - after.eta_seconds,
          cancelFirst ? 180 : 120,
        );
        assert.equal(await f.pair(), undefined);
        assert.deepEqual(
          (
            await db.query(
              "SELECT order_id FROM dispatch_offers WHERE rider_id=$1 AND status='ACCEPTED'",
              [f.rider.id],
            )
          ).rows,
          [{ order_id: keep.id }],
        );
        await f.change(keep.id, 'DELIVERED');
        assert.equal((await survivor.next()).status, 'DELIVERED');
      } finally {
        survivor.abort();
      }
    }
    console.log(
      'PASS: cancelling either READY order releases one slot and recomputes the picked-up survivor ETA',
    );
  } finally {
    await app.close();
  }
}
