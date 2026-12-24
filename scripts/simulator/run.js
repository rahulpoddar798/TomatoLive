import assert from 'node:assert/strict';
import console from 'node:console';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepare, accept, pickup, ping, deliver } from './lifecycle.js';
import { createApp } from '../../dist/app.js';
import { withWorker } from '../../tests/dispatch/worker.js';
import { audit, timings, cutoff, misses, windowMs, drainMs } from './audit.js';

const near = { lat: 12.97, lng: 77.59 };
const limitedSupply = (profile) =>
  profile === 'shortage' || profile === 'surge';
const localRiders = 20;

async function drive(base, api, actors, orders, profile, count) {
  // Seed each rider on their own five-second cadence before submitting orders.
  const warmup = count > 1 ? 5000 : 0;
  const start = performance.now() + warmup;
  const paired = profile === 'batching';
  const saturation = profile === 'saturation' || paired;
  let routes = 0;
  const paced = profile === 'load';
  const limit = paced
    ? windowMs + drainMs
    : saturation || limitedSupply(profile)
      ? 120000
      : 45000;
  let accepted = 0,
    delivered = 0;
  let ignored;
  let stopped = false;
  async function riderLoop(rider, i) {
    const active = [];
    const offset = (i * (warmup || 1000)) / actors.riders.length - warmup;
    for (let tick = 0; !stopped; tick++) {
      await sleep(
        Math.max(0, start + offset + tick * 1000 - performance.now()),
      );
      if (stopped) return;
      assert.ok(
        performance.now() - start < limit,
        'Simulation deadline exceeded',
      );
      if (tick % 5 === 0) {
        const step = tick / 5;
        // The outer group stays 6–7.6 km north of all randomized pickups.
        const extra = limitedSupply(profile) && i >= localRiders ? 0.06 : 0;
        const point = {
          lat: near.lat + extra + (10 - Math.abs((step % 20) - 10)) * 0.0003,
          lng: near.lng + i * 0.00001,
        };
        const motion = await ping(api, rider, point);
        if (active.some((o) => o.picked)) {
          const completed = active.filter((o) => o.picked);
          if (paired) {
            const { batch } = await api('riders/' + rider.id + '/route', rider);
            assert.deepEqual(batch.pickup_order_ids, []);
            assert.deepEqual(
              [...batch.delivery_order_ids].sort(),
              completed.map((o) => o.id).sort(),
            );
            assert.equal(completed.length, 2);
            for (const id of batch.delivery_order_ids)
              await deliver(api, orders.get(id), motion);
            routes++;
          } else
            await Promise.all(
              completed.map((order) => deliver(api, order, motion)),
            );
          for (const order of completed)
            active.splice(active.indexOf(order), 1);
          delivered += completed.length;
          if (delivered === count) stopped = true;
        }
      }
      if (stopped) return;
      if (performance.now() < start) continue;
      const { offers } =
        active.length === rider.capacity
          ? { offers: [] }
          : await api('riders/' + rider.id + '/offers', rider);
      assert.ok(
        offers.length + active.length <= rider.capacity,
        'Rider over capacity',
      );
      for (const offer of offers) {
        const order = orders.get(offer.order_id);
        if (profile === 'timeout') {
          ignored ??= { rider, offer };
          if (offer.offer_id === ignored.offer.offer_id) continue;
          assert.equal(offer.order_id, ignored.offer.order_id);
          assert.notEqual(rider.id, ignored.rider.id);
          await api(
            'riders/' +
              ignored.rider.id +
              '/offers/' +
              ignored.offer.offer_id +
              '/accept',
            ignored.rider,
            null,
            409,
          );
        }
        await accept(api, rider, order, offer, paired);
        active.push(order);
        accepted++;
      }
      // Keep all reservations open until the entire fleet is at capacity.
      if (!saturation || accepted === count) {
        for (const order of active)
          if (!order.picked) await pickup(base, api, order);
      }
    }
  }
  const tasks = actors.riders.map(riderLoop);
  let next = 0;
  async function producer() {
    if (warmup) await sleep(Math.max(0, start - performance.now()));
    while (!stopped && next < count) {
      const index = next++;
      if (paced || paired) {
        // One kitchen in the paired case must sustain two status calls per order.
        const interval = paired ? 120 : windowMs / count;
        await sleep(Math.max(0, start + index * interval - performance.now()));
        if (stopped) return;
      }
      await prepare(
        api,
        orders,
        actors.customers[index],
        actors.restaurants[index % actors.restaurants.length],
        {
          lat: near.lat + 0.006,
          lng: near.lng + (paired ? index * 0.000005 : 0),
        },
        index % 10 === 0,
      );
    }
  }
  for (let i = 0; i < Math.min(count, 10); i++) tasks.push(producer());
  try {
    await Promise.all(tasks);
    const all = [...orders.values()];
    return {
      elapsed_ms: Math.ceil(Math.max(...all.map((o) => o.confirmed)) - start),
      ...(paced ? cutoff(all, start) : {}),
      ...(paired ? { routes } : {}),
    };
  } finally {
    stopped = true;
    for (const order of orders.values()) order.stream?.abort();
    await Promise.allSettled(tasks);
  }
}

function client(base, metrics) {
  return async (path, actor, body, expected = 200, headers = {}) => {
    const start = performance.now();
    const post = body !== undefined;
    const response = await globalThis.fetch(base + '/api/' + path, {
      method: post ? 'POST' : 'GET',
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(10000),
      headers: {
        ...(actor && { authorization: 'Bearer ' + actor.token }),
        ...(body && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    const elapsed = performance.now() - start;
    if (path.endsWith('/location')) metrics.location.push(elapsed);
    if (path.endsWith('/accept') && response.ok) metrics.accept.push(elapsed);
    assert.equal(
      response.status,
      expected,
      path + ' returned ' + response.status,
    );
    return result;
  };
}

export async function simulateOrders(databaseUrl, db, profile, both = false) {
  const [{ name }] = (await db.query('SELECT current_database() AS name')).rows;
  assert.match(name, /^tomato_check_[a-f0-9]{32}$/);
  assert.equal(new globalThis.URL(databaseUrl).pathname, '/' + name);
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    app.useLogger(false);
    app.getHttpAdapter().getInstance().log.level = 'silent';
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const metrics = { location: [], accept: [] };
    const api = client(base, metrics);
    await withWorker(databaseUrl, async () => {
      const count =
        profile === 'load'
          ? 300
          : ['saturation', 'batching'].includes(profile) ||
              limitedSupply(profile)
            ? 200
            : 1;
      const batch = {
        riders: count > 1 ? 100 : 2,
        restaurants: count > 1 && profile !== 'batching' ? 10 : 1,
        customers: count,
        near,
        rider_capacity: 2,
      };
      const actors = await api('eval/actors', null, batch);
      for (const role of ['riders', 'restaurants', 'customers']) {
        assert.equal(actors[role].length, batch[role]);
        assert.ok(actors[role].every((a) => a.id && a.token));
      }
      assert.ok(
        actors.riders.every((r) => r.capacity === batch.rider_capacity),
      );
      const orders = new Map();
      const clock = await drive(base, api, actors, orders, profile, count);
      assert.equal(orders.size, count);
      const summary = await audit(db, orders, actors.riders);
      if (limitedSupply(profile)) {
        const outer = new Set(
          actors.riders.slice(localRiders).map((rider) => rider.id),
        );
        const { rows } = await db.query(
          'SELECT rider_id,surge,radius_meters::int AS radius FROM dispatch_offers',
        );
        let expanded = 0;
        for (const row of rows) {
          assert.equal(row.surge, outer.has(row.rider_id));
          assert.equal(row.radius, row.surge ? 8000 : 5000);
          if (row.surge) expanded++;
        }
        assert.equal(expanded > 0, profile === 'surge');
        if (profile === 'shortage')
          assert.ok(summary.peak_slots <= localRiders * 2);
        summary.expanded_offers = expanded;
      }
      if (profile === 'saturation' || profile === 'batching')
        assert.equal(summary.peak_slots, 200);
      if (profile === 'batching') {
        assert.equal(clock.routes, 100);
        assert.equal(
          (await db.query('SELECT rider_id FROM delivery_batches')).rowCount,
          0,
        );
      }
      if (profile === 'load') assert.ok(summary.reused_slots >= 100);
      assert.equal(summary.expired, profile === 'timeout' ? 1 : 0);
      const observed = [...orders.values()].filter((o) => o.track);
      assert.equal(observed.length, Math.ceil(count / 10));
      assert.equal(metrics.accept.length, orders.size);
      const report = {
        profile,
        ...(both
          ? {
              batching_enabled: true,
              surge_enabled: true,
              rider_opt_in: profile === 'batching',
            }
          : {}),
        ...clock,
        riders: batch.riders,
        delivered: orders.size,
        ...summary,
        accept: timings(metrics.accept),
        location: timings(metrics.location),
        tracking: timings(observed.map((o) => o.propagation)),
      };
      console.log(JSON.stringify({ ...report, p95_misses: misses(report) }));
    });
  } finally {
    await app.close();
  }
}
