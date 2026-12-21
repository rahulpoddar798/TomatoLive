import assert from 'node:assert/strict';
import console from 'node:console';
import { Dispatcher } from '../../dist/dispatch/dispatch.js';
import { until, withWorker, interrupt } from './worker.js';
import { repair } from '../../dist/dispatch/repair.js';

export async function checkRecovery({
  databaseUrl,
  database,
  rows,
  probe,
  app,
  kitchen,
  riders,
  ready,
  change,
}) {
  const dispatcher = new Dispatcher(database);
  const tick = () => dispatcher.processOne();
  const drain = async () => {
    for (let i = 0; i < 50; i++) if (!(await tick())) return;
    assert.fail('queue did not settle');
  };
  const active = async (id) =>
    (
      await rows(
        "SELECT * FROM dispatch_offers WHERE order_id=$1 AND status IN ('PENDING','ACCEPTED')",
        id,
      )
    )[0];
  const actor = (offer) => riders.find((r) => r.id === offer.rider_id);
  const answer = async (offer, action = 'accept') =>
    (
      await app.inject({
        method: 'POST',
        url:
          '/api/riders/' +
          offer.rider_id +
          '/offers/' +
          offer.id +
          '/' +
          action,
        headers: { authorization: 'Bearer ' + actor(offer).token },
      })
    ).statusCode;
  const cancel = (id) => change(kitchen, id, 'CANCELLED');
  const refresh = () =>
    rows('UPDATE rider_locations SET last_seen_at=clock_timestamp()');
  const eventCount = async (id, kind) =>
    (
      await rows(
        'SELECT id FROM order_events WHERE order_id=$1 AND kind=$2',
        id,
        kind,
      )
    ).length;
  const id = await ready();
  await drain();
  const offer = await active(id);
  await rows('BEGIN');
  let blocked;
  try {
    await rows(
      'SELECT rider_id FROM rider_locations WHERE rider_id=$1 FOR UPDATE',
      offer.rider_id,
    );
    blocked = answer(offer);
    await until(
      async () =>
        (
          await rows(
            'SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pg_backend_pid()=ANY(pg_blocking_pids(pid))',
          )
        ).length,
      1500,
    );
    for (const [table, column, value] of [
      ['orders', 'id', id],
      ['dispatch_offers', 'id', offer.id],
      ['rider_slots', 'rider_id', offer.rider_id],
    ]) {
      await assert.rejects(
        probe.query(
          'SELECT 1 FROM ' +
            table +
            ' WHERE ' +
            column +
            '=$1 FOR UPDATE NOWAIT',
          [value],
        ),
        { code: '55P03' },
      );
    }
  } finally {
    await rows('COMMIT');
  }
  assert.equal(await blocked, 200);
  await cancel(id);
  const lateId = await ready();
  await drain();
  const late = await active(lateId);
  await rows('BEGIN');
  let pending;
  try {
    await rows('SELECT id FROM orders WHERE id=$1 FOR UPDATE', lateId);
    pending = answer(late);
    await until(
      async () =>
        (
          await rows(
            'SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pg_backend_pid()=ANY(pg_blocking_pids(pid))',
          )
        ).length,
      1500,
    );
    await rows(
      "UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '31 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      late.id,
    );
  } finally {
    await rows('COMMIT');
  }
  assert.equal(await pending, 409);
  assert.equal(await eventCount(lateId, 'OFFER_EXPIRED'), 1);
  assert.equal(await active(lateId), undefined);
  await cancel(lateId);
  await drain();
  await refresh();
  console.log(
    'PASS: verified order, offer, slot and heartbeat locks and post-lock database deadline',
  );
  const jobs = (id) =>
    rows('SELECT * FROM dispatch_jobs WHERE order_id=$1', id);
  const due = (id) =>
    rows(
      'UPDATE dispatch_jobs SET run_at=clock_timestamp() WHERE order_id=$1',
      id,
    );
  const compete = () => Promise.all(Array.from({ length: 5 }, drain));
  const duplicate = async (id) =>
    rows(
      'INSERT INTO dispatch_jobs(kind,order_id,offer_id) SELECT kind,order_id,offer_id FROM dispatch_jobs CROSS JOIN generate_series(1,4) WHERE order_id=$1',
      id,
    );
  await rows(
    "UPDATE rider_locations SET last_seen_at=clock_timestamp()-interval '61 seconds'",
  );
  const many = await ready();
  await duplicate(many);
  await compete();
  assert.equal((await jobs(many)).length, 1, 'one deferred retry');
  await refresh();
  await due(many);
  await duplicate(many);
  await compete();
  const first = await active(many);
  assert.equal(await eventCount(many, 'OFFER_CREATED'), 1);
  await due(many);
  await compete();
  assert.equal(
    (await jobs(many))[0]?.run_at.getTime(),
    first.expires_at.getTime(),
    'restore early timeout',
  );
  const age = (id) =>
    rows(
      "UPDATE dispatch_offers SET offered_at=clock_timestamp()-interval '31 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      id,
    );
  await age(first.id);
  await duplicate(many);
  await due(many);
  await compete();
  const replacement = await active(many);
  assert.notEqual(replacement.rider_id, first.rider_id);
  assert.equal(await eventCount(many, 'OFFER_EXPIRED'), 1);
  assert.equal(await eventCount(many, 'OFFER_CREATED'), 2);
  const stale = () =>
    rows(
      "INSERT INTO dispatch_jobs(kind,order_id,offer_id) VALUES('EXPIRE_OFFER',$1,$2),('DISPATCH',$1,NULL)",
      many,
      first.id,
    );
  await stale();
  await compete();
  assert.equal((await active(many)).id, replacement.id);
  assert.equal(await answer(replacement), 200);
  await stale();
  await due(many);
  await compete();
  assert.equal((await active(many)).status, 'ACCEPTED');
  await cancel(many);
  console.log('PASS: duplicate jobs, early timeout and stale work');
  const bad = await ready(),
    good = await ready();
  await rows(`CREATE SEQUENCE conflict_count;
 CREATE FUNCTION simulate_failure() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
 IF NEW.kind='OFFER_CREATED' AND NEW.order_id='${bad}' THEN
 PERFORM nextval('conflict_count');
 RAISE EXCEPTION 'private probe' USING ERRCODE='40001';
 END IF;
 RETURN NEW;
 END $$;
 CREATE TRIGGER failure BEFORE INSERT ON order_events FOR EACH ROW EXECUTE FUNCTION simulate_failure()`);
  const count = async () =>
    Number((await rows('SELECT last_value FROM conflict_count'))[0].last_value);
  await assert.rejects(tick());
  assert.equal((await jobs(bad)).length, 1);
  assert.equal(await active(bad), undefined);
  await assert.rejects(tick());
  assert.equal(await active(good), undefined);
  console.log('PASS: reproduced starvation on raw claims');
  const warnings = [];
  const work = () => dispatcher.processOne((msg) => warnings.push(msg));
  await work();
  assert.equal(await count(), 5);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /delayed 2s/);
  assert.doesNotMatch(warnings[0], /private probe/);
  assert.equal(await active(bad), undefined);
  assert.equal(await eventCount(bad, 'OFFER_CREATED'), 0);
  assert.equal((await jobs(bad))[0].attempts, 1);
  await work();
  assert.ok(await active(good));
  await rows('ALTER SEQUENCE conflict_count RESTART WITH 6');
  await rows(`CREATE OR REPLACE FUNCTION simulate_failure() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
 IF NEW.kind='OFFER_CREATED' AND nextval('conflict_count')=6 THEN
 RAISE EXCEPTION 'retry once' USING ERRCODE='40P01';
 END IF;
 RETURN NEW;
 END $$`);
  await due(bad);
  await work();
  assert.equal(await count(), 7);
  assert.equal(warnings.length, 1);
  assert.equal(await eventCount(bad, 'OFFER_CREATED'), 1);
  await rows('DROP TRIGGER failure ON order_events');
  await cancel(bad);
  await cancel(good);
  console.log('PASS: bounded conflicts, rollback, progress and recovery');
  const removeJobs = (id) =>
    rows('DELETE FROM dispatch_jobs WHERE order_id=$1', id);
  await refresh();
  const assigned = await ready(),
    waiting = await ready();
  await drain();
  assert.equal(await answer(await active(assigned)), 200);
  const pendingOffer = await active(waiting);
  await rows(
    "UPDATE rider_locations SET last_seen_at=clock_timestamp()-interval '61 seconds'",
  );
  const deferred = await ready();
  await drain();
  await rows(
    "UPDATE dispatch_jobs SET run_at=clock_timestamp()+interval '1 hour' WHERE order_id=$1",
    deferred,
  );
  const original = await jobs(deferred);
  const lost = await ready();
  for (const key of [assigned, waiting, lost, good]) await removeJobs(key);
  assert.equal(
    (
      await Promise.all(Array.from({ length: 5 }, () => repair(database)))
    ).reduce((a, b) => a + b),
    2,
  );
  assert.equal((await jobs(assigned)).length, 0);
  assert.equal((await active(assigned)).status, 'ACCEPTED');
  assert.equal((await jobs(good)).length, 0);
  assert.deepEqual(await jobs(deferred), original);
  assert.equal(
    (await jobs(waiting))[0].run_at.getTime(),
    pendingOffer.expires_at.getTime(),
  );
  assert.equal((await jobs(lost))[0].kind, 'DISPATCH');
  assert.equal(await repair(database), 0);
  await cancel(assigned);
  await cancel(deferred);
  await removeJobs(lost);
  await refresh();
  await withWorker(databaseUrl, async () => {
    await until(() => active(lost));
    await age(pendingOffer.id);
    await removeJobs(waiting);
    await until(
      async () => (await active(waiting))?.id !== pendingOffer.id,
      22000,
    );
    await until(() => active(waiting));
    assert.equal(await eventCount(waiting, 'OFFER_EXPIRED'), 1);
  });
  await cancel(lost);
  await cancel(waiting);
  console.log('PASS: concurrent repair, startup and periodic recovery');
  await refresh();
  const crash = await ready();
  const [initial] = await jobs(crash);
  await interrupt(
    databaseUrl,
    async (claim) => {
      assert.equal(await until(claim, 15000), crash);
      await assert.rejects(
        probe.query(
          'SELECT id FROM dispatch_jobs WHERE id=$1 FOR UPDATE NOWAIT',
          [initial.id],
        ),
        { code: '55P03' },
      );
    },
    'tests/dispatch/hold-claim.js',
  );
  assert.deepEqual(await jobs(crash), [initial]);
  assert.equal(await active(crash), undefined);
  await interrupt(databaseUrl, () => until(() => active(crash), 15000));
  const committed = await active(crash);
  assert.equal(await eventCount(crash, 'OFFER_CREATED'), 1);
  assert.equal((await jobs(crash))[0].offer_id, committed.id);
  await age(committed.id);
  await due(crash);
  await withWorker(databaseUrl, async () => {
    await until(async () => (await eventCount(crash, 'OFFER_CREATED')) === 2);
    assert.equal(await eventCount(crash, 'OFFER_EXPIRED'), 1);
    assert.notEqual((await active(crash)).rider_id, committed.rider_id);
  });
  await cancel(crash);
  console.log(
    'PASS: process death before and after commit, restart and overdue expiry',
  );
  const statusCode = async (user, id, status) =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/orders/' + id + '/status',
        headers: { authorization: 'Bearer ' + user.token },
        payload: { status },
      })
    ).statusCode;
  const invariants = async () => {
    assert.deepEqual(
      await rows(`SELECT order_id FROM dispatch_offers GROUP BY order_id
 HAVING count(*) FILTER(WHERE accepted_at IS NOT NULL)>1 OR count(*) FILTER(WHERE closed_at IS NULL)>1
 OR bool_or(accepted_at>=expires_at)`),
      [],
    );
    assert.deepEqual(
      await rows(`SELECT rider_id FROM dispatch_offers d WHERE closed_at IS NULL GROUP BY rider_id
 HAVING count(*)>count(DISTINCT slot_no) OR count(*)>(SELECT count(*) FROM rider_slots s WHERE s.rider_id=d.rider_id)`),
      [],
    );
    assert.deepEqual(
      await rows(`SELECT order_id FROM dispatch_offers d JOIN orders o ON o.id=d.order_id
 WHERE d.closed_at IS NULL AND o.status IN ('CANCELLED','DELIVERED')`),
      [],
    );
  };
  for (let round = 0; round < 5; round++) {
    await refresh();
    const ids = await Promise.all(Array.from({ length: 5 }, ready));
    await compete();
    for (const key of ids) if (!(await active(key))) await due(key);
    await drain();
    const offers = await rows(
      "SELECT * FROM dispatch_offers WHERE order_id=ANY($1::uuid[]) AND status='PENDING'",
      ids,
    );
    assert.equal(offers.length, 3);
    await invariants();
    const [pickup, contest, timeout] = offers;
    await age(timeout.id);
    await due(timeout.order_id);
    const [double, split, lateAnswer] = await Promise.all([
      Promise.all([answer(pickup), answer(pickup)]),
      Promise.all([answer(contest), answer(contest, 'reject')]),
      answer(timeout),
      compete(),
    ]);
    assert.deepEqual(double.sort(), [200, 409]);
    assert.deepEqual(split.sort(), [200, 409]);
    assert.equal(lateAnswer, 409);
    assert.equal(await eventCount(timeout.order_id, 'OFFER_EXPIRED'), 1);
    const take = () => statusCode(actor(pickup), pickup.order_id, 'PICKED_UP');
    const stop = () => statusCode(kitchen, pickup.order_id, 'CANCELLED');
    const results = await Promise.all(
      round % 2 ? [stop(), take()] : [take(), stop()],
    );
    const [picked, cancelled] = round % 2 ? results.reverse() : results;
    if (picked === 200) {
      assert.equal(cancelled, 409);
      await change(actor(pickup), pickup.order_id, 'DELIVERED');
    } else {
      assert.equal(picked, 403);
      assert.equal(cancelled, 200);
    }
    await invariants();
    for (const key of ids) if (key !== pickup.order_id) await cancel(key);
    await drain();
    await invariants();
    assert.equal(
      (await rows('SELECT 1 FROM dispatch_offers WHERE closed_at IS NULL'))
        .length,
      0,
    );
  }
  console.log(
    'PASS: five rounds of contention, rider actions, expiry, cancellation and pickup',
  );
}
