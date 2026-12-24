import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { until, withWorker } from './worker.js';
import { createApp } from '../../dist/app.js';
import { Database } from '../../dist/database/database.js';
import { runNext } from '../../dist/dispatch/queue.js';
import { deliver, success } from '../payments/http.js';

export async function checkDispatch(databaseUrl, db, recoveryProbe) {
  assert.match(
    (await db.query('select current_database() as name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  process.env.ENABLE_EVAL = 'true';
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    const database = app.get(Database);
    const rows = async (query, ...params) =>
      (await db.query(query, params)).rows;
    const request = async (actor, method, url, payload, expected = 200) => {
      const res = await app.inject({
        method,
        url,
        payload,
        headers: {
          ...(actor ? { authorization: 'Bearer ' + actor.token } : {}),
          'idempotency-key': randomUUID(),
        },
      });
      assert.equal(
        res.statusCode,
        expected,
        method + ' ' + url + ' returned ' + res.statusCode,
      );
      if (expected >= 400)
        assert.equal(res.json().error.request_id, res.headers['x-request-id']);
      return res.json();
    };
    const {
      customers: [customer],
      restaurants: [kitchen],
      riders,
    } = await request(null, 'POST', '/api/eval/actors', {
      riders: 3,
      customers: 1,
      restaurants: 1,
      rider_capacity: 1,
      near: { lat: 12, lng: 77 },
    });
    const change = (actor, id, status, code) =>
      request(actor, 'POST', '/api/orders/' + id + '/status', { status }, code);
    const ready = async () => {
      const { id } = await request(
        customer,
        'POST',
        '/api/orders',
        {
          restaurant_id: kitchen.id,
          delivery: { lat: 12, lng: 77 },
          items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
        },
        201,
      );
      assert.equal((await deliver(app, success(id))).statusCode, 200);
      await change(kitchen, id, 'ACCEPTED');
      await change(kitchen, id, 'READY');
      return id;
    };
    if (recoveryProbe) {
      const { checkRecovery } = await import('./recovery.js');
      await checkRecovery({
        databaseUrl,
        database,
        db,
        probe: recoveryProbe,
        rows,
        app,
        kitchen,
        riders,
        ready,
        change,
      });
      return;
    }
    const first = await ready(),
      second = await ready();
    const jobs = () =>
      rows('SELECT order_id FROM dispatch_jobs ORDER BY run_at,id');
    assert.deepEqual(await jobs(), [{ order_id: first }, { order_id: second }]);
    assert.equal((await rows('SELECT id FROM dispatch_offers')).length, 0);
    await assert.rejects(
      runNext(database, async (_, job) => {
        assert.equal(job.orderId, first);
        await runNext(database, async (_, next) =>
          assert.equal(next.orderId, second),
        );
        throw new Error('rollback probe');
      }),
      /rollback probe/,
    );
    assert.deepEqual(await jobs(), [{ order_id: first }]);
    await rows(
      "UPDATE dispatch_jobs SET run_at=clock_timestamp()+interval '1 hour'",
    );
    const unexpected = async () => assert.fail('unexpected dispatch');
    assert.equal(await runNext(database, unexpected), false);
    await change(kitchen, first, 'CANCELLED');
    await rows('UPDATE dispatch_jobs SET run_at=clock_timestamp()');
    assert.equal(await runNext(database, unexpected), true);
    assert.deepEqual(await jobs(), []);
    await change(kitchen, second, 'CANCELLED');
    console.log(
      'PASS: HTTP queues only, due order, SKIP LOCKED, rollback and stale job cleanup',
    );
    const { Dispatcher } = await import('../../dist/dispatch/dispatch.js');
    const dispatcher = new Dispatcher(database);
    const tick = async () => assert.equal(await dispatcher.processOne(), true);
    const [near, tied, far] = riders.sort((a, b) => a.id.localeCompare(b.id));
    await rows(
      'UPDATE restaurants SET pickup=ST_SetSRID(ST_Point(77,12),4326) WHERE id=$1',
      kitchen.id,
    );
    const ping = (actor, lat = 12) =>
      request(actor, 'POST', '/api/riders/' + actor.id + '/location', {
        lat,
        lng: 77,
      });
    const refresh = () =>
      Promise.all([ping(near), ping(tied), ping(far, 12.01)]);
    await refresh();
    const id = await ready();
    const offers = (orderId) =>
      rows(
        "SELECT *,expires_at=offered_at+interval '30 seconds' AS exact FROM dispatch_offers WHERE order_id=$1 ORDER BY offered_at",
        orderId,
      );
    await rows(
      "ALTER TABLE dispatch_jobs ADD CONSTRAINT fail_expiry CHECK(kind<>'EXPIRE_OFFER') NOT VALID",
    );
    try {
      await assert.rejects(dispatcher.processOne());
    } finally {
      await rows('ALTER TABLE dispatch_jobs DROP CONSTRAINT fail_expiry');
    }
    assert.deepEqual(await offers(id), []);
    assert.deepEqual(await jobs(), [{ order_id: id }]);
    await tick();
    const [offer] = await offers(id);
    assert.equal(offer.rider_id, near.id);
    assert.equal(offer.status, 'PENDING');
    assert.ok(offer.exact);
    assert.equal(
      (
        await rows(
          "SELECT j.id FROM dispatch_jobs j JOIN dispatch_offers o ON o.id=j.offer_id WHERE o.id=$1 AND j.run_at=o.expires_at AND j.kind='EXPIRE_OFFER'",
          offer.id,
        )
      ).length,
      1,
    );
    const enqueue = (orderId) =>
      rows(
        "INSERT INTO dispatch_jobs(order_id,kind) VALUES($1,'DISPATCH')",
        orderId,
      );
    await enqueue(id);
    await tick();
    assert.equal((await offers(id)).length, 1);
    assert.equal(
      (
        await rows(
          "SELECT id FROM order_events WHERE order_id=$1 AND kind='OFFER_CREATED'",
          id,
        )
      ).length,
      1,
    );
    const next = await ready();
    await tick();
    assert.equal((await offers(next))[0].rider_id, tied.id);
    await change(kitchen, next, 'CANCELLED');
    console.log(
      'PASS: atomic reservation and expiry job, rollback, nearest tie, capacity and duplicate job',
    );
    const route = (actor) => '/api/riders/' + actor.id + '/offers';
    const list = (actor, target = actor, expected) =>
      request(actor, 'GET', route(target), undefined, expected);
    assert.deepEqual(await list(near), {
      offers: [{ offer_id: offer.id, order_id: id }],
    });
    assert.deepEqual(await list(tied), { offers: [] });
    await list(null, near, 401);
    for (const actor of [kitchen, customer, tied]) await list(actor, near, 403);
    await list(near, { id: 'bad' }, 400);
    const age = async (offerId) =>
      rows(
        "UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '31 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        offerId,
      );
    const expiredId = await ready();
    await tick();
    const [expired] = await offers(expiredId);
    await age(expired.id);
    assert.deepEqual(await list(tied), { offers: [] });
    console.log(
      'PASS: exact offers contract, ownership and filtering cancelled and expired offers',
    );
    const answer = (
      actor,
      offerId,
      action = 'accept',
      code = 200,
      target = actor,
    ) =>
      request(
        actor,
        'POST',
        route(target) + '/' + offerId + '/' + action,
        undefined,
        code,
      );
    await answer(tied, offer.id, 'accept', 403);
    await answer(tied, offer.id, 'accept', 403, near);
    await answer(customer, offer.id, 'accept', 403, near);
    await answer(null, offer.id, 'accept', 401, near);
    await answer(near, randomUUID(), 'accept', 404);
    await answer(near, 'bad', 'accept', 400);
    await answer(tied, expired.id, 'accept', 409);
    assert.equal((await offers(expiredId))[0].status, 'EXPIRED');
    await change(kitchen, expiredId, 'CANCELLED');
    await tick();
    assert.deepEqual(await answer(near, offer.id), {
      offer_id: offer.id,
      order_id: id,
      status: 'ACCEPTED',
    });
    await answer(near, offer.id, 'accept', 409);
    assert.deepEqual(await list(near), { offers: [] });
    assert.equal(
      (await rows('SELECT status FROM orders WHERE id=$1', id))[0].status,
      'READY',
    );
    assert.equal(
      (
        await rows(
          'SELECT id FROM dispatch_offers WHERE id=$1 AND accepted_at<expires_at',
          offer.id,
        )
      ).length,
      1,
    );
    await change(kitchen, id, 'CANCELLED');
    await answer(near, offer.id, 'accept', 409);
    for (const reason of ['offline', 'outside']) {
      await refresh();
      const invalid = await ready();
      await tick();
      const [item] = await offers(invalid);
      if (reason === 'offline')
        await rows(
          "UPDATE rider_locations SET last_seen_at=clock_timestamp()-interval '60 seconds' WHERE rider_id=$1",
          near.id,
        );
      else await ping(near, 13);
      await answer(near, item.id, 'accept', 409);
      assert.equal((await offers(invalid))[0].status, 'CANCELLED');
      assert.equal(
        (
          await rows(
            "SELECT id FROM dispatch_jobs WHERE order_id=$1 AND kind='DISPATCH'",
            invalid,
          )
        ).length,
        1,
      );
      await change(kitchen, invalid, 'CANCELLED');
      await tick();
    }
    console.log(
      'PASS: owner acceptance, late conflict, stale and out-of-range release and requeue',
    );
    const drain = async () => {
      for (let i = 0; i < 40; i++) if (!(await dispatcher.processOne())) return;
      assert.fail('queue did not settle');
    };
    const due = async (orderId) =>
      rows(
        "UPDATE dispatch_jobs SET run_at=clock_timestamp() WHERE order_id=$1 AND kind='DISPATCH'",
        orderId,
      );
    await refresh();
    const reroute = await ready();
    await drain();
    const [initial] = await offers(reroute);
    assert.deepEqual(await answer(near, initial.id, 'reject'), {
      offer_id: initial.id,
      order_id: reroute,
      status: 'REJECTED',
    });
    await answer(near, initial.id, 'reject', 409);
    await drain();
    const replacement = (await offers(reroute)).at(-1);
    assert.equal(replacement.rider_id, tied.id);
    await rows(
      'UPDATE dispatch_jobs SET run_at=clock_timestamp() WHERE offer_id=$1',
      initial.id,
    );
    await drain();
    assert.deepEqual(await list(tied), {
      offers: [{ offer_id: replacement.id, order_id: reroute }],
    });
    await ping(far, 13);
    await answer(tied, replacement.id, 'reject');
    for (const [index, delay] of [2, 4, 8, 15, 15].entries()) {
      await drain();
      const [retry] = await rows(
        "SELECT attempts,round(extract(epoch FROM run_at-created_at))::int AS delay FROM dispatch_jobs WHERE order_id=$1 AND kind='DISPATCH'",
        reroute,
      );
      assert.equal(retry.attempts, index + 1);
      assert.equal(retry.delay, delay);
      assert.equal((await offers(reroute)).length, 2);
      await due(reroute);
    }
    await ping(far, 12.01);
    await drain();
    assert.equal((await offers(reroute)).at(-1).rider_id, far.id);
    await change(kitchen, reroute, 'CANCELLED');
    console.log(
      'PASS: rejection, stale timeout safety, no repeated rejection and 2/4/8/15/15 retry delays',
    );
    await refresh();
    const timeout = await ready();
    await drain();
    const [waiting] = await offers(timeout);
    assert.equal(waiting.rider_id, near.id);
    await sleep(30050);
    await refresh();
    assert.deepEqual(await list(near), { offers: [] });
    await drain();
    const timed = await offers(timeout);
    assert.equal(timed[0].status, 'EXPIRED');
    assert.equal(timed[1].rider_id, tied.id);
    await answer(near, waiting.id, 'accept', 409);
    await ping(far, 13);
    await answer(tied, timed[1].id, 'reject');
    await drain();
    assert.equal((await offers(timeout)).length, 2);
    await rows(
      "UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '91 seconds',expires_at=clock_timestamp()-interval '61 seconds' WHERE id=$1",
      waiting.id,
    );
    await due(timeout);
    await drain();
    assert.equal((await offers(timeout)).at(-1).rider_id, near.id);
    await change(kitchen, timeout, 'CANCELLED');
    console.log(
      'PASS: real 30-second deadline, immediate next rider and 60-second cooldown',
    );
    await refresh();
    const pending = async (orderId) =>
      (await offers(orderId)).find((row) => row.status === 'PENDING');
    await withWorker(databaseUrl, async () => {
      await sleep(450);
      const live = await ready();
      await until(() => pending(live));
      await change(kitchen, live, 'CANCELLED');
    });
    const stopped = await ready();
    await sleep(300);
    assert.deepEqual(await offers(stopped), []);
    await withWorker(databaseUrl, async () => {
      await until(() => pending(stopped));
      await change(kitchen, stopped, 'CANCELLED');
    });
    console.log(
      'PASS: separate process, idle polling, graceful shutdown and queued work after restart',
    );
    await refresh();
    const blocked = await ready();
    await drain();
    const blockedOffer = await pending(blocked);
    await rows(
      "UPDATE dispatch_offers SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1",
      blockedOffer.id,
    );
    await rows('BEGIN');
    let late;
    try {
      await rows(
        'SELECT slot_no FROM rider_slots WHERE rider_id=$1 FOR UPDATE',
        near.id,
      );
      late = app
        .inject({
          method: 'POST',
          url: route(near) + '/' + blockedOffer.id + '/accept',
          headers: { authorization: 'Bearer ' + near.token },
        })
        .then((r) => r.statusCode);
      await until(
        async () =>
          (
            await rows(
              'SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid)) AND datname=current_database()',
            )
          ).length,
        900,
      );
      await sleep(1050);
    } finally {
      await rows('COMMIT');
    }
    assert.equal(await late, 409);
    assert.equal((await offers(blocked))[0].status, 'EXPIRED');
    await drain();
    const alternate = await pending(blocked);
    assert.equal(alternate.rider_id, tied.id);
    const race = async (actor, offerId, actions) =>
      Promise.all(
        actions.map(
          async (action) =>
            (
              await app.inject({
                method: 'POST',
                url: route(actor) + '/' + offerId + '/' + action,
                headers: { authorization: 'Bearer ' + actor.token },
              })
            ).statusCode,
        ),
      );
    const answers = await race(tied, alternate.id, ['accept', 'reject']);
    assert.deepEqual(answers.sort(), [200, 409]);
    await change(kitchen, blocked, 'CANCELLED');
    await drain();
    console.log(
      'PASS: acceptance blocked past deadline and competing accept/reject',
    );
    await refresh();
    await rows(
      'INSERT INTO rider_slots(rider_id,slot_no) VALUES($1,2)',
      near.id,
    );
    const batch = await Promise.all(Array.from({ length: 7 }, () => ready()));
    for (const orderId of batch) await enqueue(orderId);
    await Promise.all(Array.from({ length: 4 }, () => drain()));
    const active = () =>
      rows(
        "SELECT * FROM dispatch_offers WHERE status IN ('PENDING','ACCEPTED')",
      );
    const reserved = await active();
    assert.equal(reserved.length, 4);
    assert.equal(new Set(reserved.map((r) => r.order_id)).size, 4);
    assert.equal(
      new Set(reserved.map((r) => r.rider_id + '/' + r.slot_no)).size,
      4,
    );
    assert.equal((await list(near)).offers.length, 2);
    const actorFor = (item) => riders.find((r) => r.id === item.rider_id);
    await Promise.all(
      reserved.map(async (item) => {
        assert.deepEqual(
          (await race(actorFor(item), item.id, ['accept', 'accept'])).sort(),
          [200, 409],
        );
      }),
    );
    assert.equal(
      (await active()).filter((row) => row.status === 'ACCEPTED').length,
      4,
    );
    const [assigned] = reserved;
    const owner = actorFor(assigned);
    const wrong = riders.find((r) => r.id !== owner.id);
    await change(wrong, assigned.order_id, 'PICKED_UP', 403);
    await change(owner, assigned.order_id, 'PICKED_UP');
    await change(owner, assigned.order_id, 'DELIVERED');
    assert.equal((await active()).length, 3);
    const unserved = batch.filter(
      (orderId) => !reserved.some((item) => item.order_id === orderId),
    );
    await due(unserved[0]);
    await drain();
    assert.equal((await pending(unserved[0])).rider_id, owner.id);
    for (const orderId of batch)
      if (orderId !== assigned.order_id)
        await change(kitchen, orderId, 'CANCELLED');
    assert.deepEqual(await active(), []);
    console.log(
      'PASS: four parallel consumers, seven paid orders with duplicate jobs, four slots, single winners, pickup and capacity reuse',
    );
    const spec = (await app.inject({ url: '/docs-json' })).json();
    const base = '/api/riders/{id}/offers';
    for (const action of ['', 'accept', 'reject']) {
      const op = action
        ? spec.paths[base + '/{offerId}/' + action].post
        : spec.paths[base].get;
      assert.deepEqual(op.security, [{ bearer: [] }]);
      assert.equal(op.requestBody, undefined);
      const paths = op.parameters.filter((p) => p.in === 'path');
      assert.ok(paths.every((p) => p.required));
      assert.deepEqual(
        paths.map((p) => p.name).sort(),
        action ? ['id', 'offerId'] : ['id'],
      );
      const extra = op.parameters.filter((p) => p.in !== 'path');
      if (action === 'accept') {
        assert.equal(extra.length, 1);
        const [header] = extra;
        assert.equal(header.in, 'header');
        assert.equal(header.name, 'X-Allow-Batching');
        assert.equal(header.required, false);
        assert.deepEqual(header.schema.enum, ['true', 'false']);
        assert.equal(header.schema.default, 'false');
      } else assert.deepEqual(extra, []);
      for (const code of action
        ? [200, 400, 401, 403, 404, 409]
        : [200, 400, 401, 403])
        assert.ok(op.responses[code]);
      assert.equal(
        op.responses[200].content['application/json'].schema.$ref,
        '#/components/schemas/' + (action ? 'OfferAnswer' : 'OfferList'),
      );
    }
    const schemas = spec.components.schemas;
    assert.deepEqual(schemas.OfferList.required, ['offers']);
    assert.deepEqual(schemas.Offer.required.sort(), ['offer_id', 'order_id']);
    assert.deepEqual(schemas.OfferAnswer.required.sort(), [
      'offer_id',
      'order_id',
      'status',
    ]);
    console.log(
      'PASS: authenticated offer API docs, path parameters and response fields',
    );
  } finally {
    await app.close();
  }
}
