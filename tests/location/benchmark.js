import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../../dist/app.js';

export async function benchmark(databaseUrl, db) {
  assert.match(
    (await db.query('SELECT current_database() AS name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  process.env.ENABLE_EVAL = 'true';
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/api/';
    const seed = await globalThis.fetch(base + 'eval/actors', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        riders: 100,
        restaurants: 0,
        customers: 0,
        near: { lat: 12, lng: 77 },
        rider_capacity: 2,
      }),
    });
    assert.equal(seed.status, 200);
    const { riders } = await seed.json();
    assert.equal(riders.length, 100);
    const times = [];
    let errors = 0;
    const rounds = 6;
    const start = performance.now();
    // Stagger riders over five seconds and schedule by elapsed time to avoid drift.
    await Promise.all(
      riders.map(async ({ id, token }, i) => {
        for (let round = 0; round < rounds; round++) {
          await sleep(
            Math.max(0, start + round * 5000 + i * 50 - performance.now()),
          );
          const sent = performance.now();
          try {
            const res = await globalThis.fetch(
              base + 'riders/' + id + '/location',
              {
                method: 'POST',
                signal: globalThis.AbortSignal.timeout(5000),
                headers: {
                  authorization: 'Bearer ' + token,
                  'content-type': 'application/json',
                },
                body: JSON.stringify({
                  lat: 12 + i / 1000,
                  lng: 77 + round / 1000,
                }),
              },
            );
            const result = await res.json();
            if (
              res.status !== 200 ||
              result.rider_id !== id ||
              !Number.isFinite(Date.parse(result.last_seen_at))
            )
              errors++;
          } catch {
            errors++;
          }
          times.push(performance.now() - sent);
        }
      }),
    );
    const elapsed = performance.now() - start;
    const rows = (
      await db.query(
        'SELECT count(*)::int AS total,count(*) FILTER (WHERE ST_X(position)=$1)::int AS latest FROM rider_locations',
        [77 + (rounds - 1) / 1000],
      )
    ).rows[0];
    times.sort((a, b) => a - b);
    const pct = (p) =>
      Number(times[Math.ceil(times.length * p) - 1].toFixed(2));
    console.log(
      'Location benchmark',
      JSON.stringify({
        requests: times.length,
        errors,
        elapsed_ms: Math.round(elapsed),
        p50_ms: pct(0.5),
        p95_ms: pct(0.95),
        p99_ms: pct(0.99),
        rows,
      }),
    );
    assert.equal(errors, 0);
    assert.equal(times.length, 600);
    assert.deepEqual(rows, { total: 100, latest: 100 });
  } finally {
    await app.close();
  }
}
