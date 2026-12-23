import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import process from 'node:process';
import { createApp } from '../../dist/app.js';
import { RateLimits, policies } from '../../dist/operations/limits.js';
import { Tokens } from '../../dist/auth/tokens.js';
import { deliver, success } from '../payments/http.js';
import { Database } from '../../dist/database/database.js';
import { Dispatcher } from '../../dist/dispatch/dispatch.js';
import { streamClient } from '../tracking/stream.js';
import { until } from '../dispatch/worker.js';
import { Metrics } from '../../dist/operations/metrics.js';

function rejected(res, seconds) {
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['retry-after'], String(seconds));
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.ok(res.headers['x-request-id']);
  assert.deepEqual(res.json(), {
    error: {
      code: 'TOO_MANY_REQUESTS',
      message: 'Too Many Requests',
      request_id: res.headers['x-request-id'],
    },
  });
}

export async function checkOperations(databaseUrl, db) {
  process.env.ENABLE_EVAL = 'true';
  delete process.env.GEMINI_API_KEY;
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    // Control limiter time only. PostgreSQL deadlines and JWTs use real clocks.
    let now = 0;
    let forwarded = 0;
    mock.method(app.get(RateLimits), 'now', () => now);
    const call = (url, actor, payload, remoteAddress = '127.0.0.1') =>
      app.inject({
        method: payload === undefined ? 'GET' : 'POST',
        url,
        remoteAddress,
        payload,
        headers: {
          ...(actor && { authorization: 'Bearer ' + actor.token }),
          'x-forwarded-for': '192.0.2.' + ++forwarded,
        },
      });
    const batch = {
      riders: 2,
      restaurants: 1,
      customers: 1,
      rider_capacity: 2,
      near: { lat: 12, lng: 77 },
    };
    const seed = await call('/api/eval/actors', null, batch);
    assert.equal(seed.statusCode, 200);
    const {
      riders: [rider, other],
      restaurants: [kitchen],
      customers: [customer],
    } = seed.json();
    const login = () => call('/api/auth/login', null, {});
    const attempts = await Promise.all(Array.from({ length: 15 }, login));
    assert.equal(attempts.filter((r) => r.statusCode === 400).length, 10);
    for (const r of attempts.filter((r) => r.statusCode !== 400))
      rejected(r, 6);
    assert.equal(
      (await call('/api/auth/login', null, {}, '127.0.0.2')).statusCode,
      400,
    );
    now = 5999;
    rejected(await login(), 1);
    now = 6000;
    assert.equal((await login()).statusCode, 400);
    for (let i = 0; i < 12; i++)
      assert.equal((await call('/api/eval/actors', null, {})).statusCode, 400);
    rejected(await call('/api/eval/actors', null, batch), 5);
    assert.equal((await db.query('SELECT id FROM users')).rowCount, 4);
    console.log(
      'PASS: login concurrency, IP separation, forwarded headers, refill, blocked evaluation writes',
    );

    const location = '/api/riders/' + rider.id + '/location';
    const point = { lat: 12, lng: 77 };
    assert.equal((await call(location, null, point)).statusCode, 401);
    assert.equal((await call(location, kitchen, point)).statusCode, 403);
    const before = (
      await db.query(
        'SELECT last_seen_at FROM rider_locations WHERE rider_id=$1',
        [rider.id],
      )
    ).rows;
    const burst = await Promise.all(
      Array.from({ length: 35 }, () => call(location, rider, {})),
    );
    assert.equal(burst.filter((r) => r.statusCode === 400).length, 30);
    for (const r of burst.filter((r) => r.statusCode !== 400)) rejected(r, 1);
    now += 1;
    const fresh = {
      token: await app
        .get(Tokens)
        .issue({ role: 'RIDER', id: rider.id.toUpperCase() }),
    };
    rejected(await call(location + '?extra=1', fresh, point, '127.0.0.2'), 1);
    rejected(
      await call('/api/riders/' + other.id + '/location', rider, point),
      1,
    );
    assert.deepEqual(
      (
        await db.query(
          'SELECT last_seen_at FROM rider_locations WHERE rider_id=$1',
          [rider.id],
        )
      ).rows,
      before,
    );
    assert.equal(
      (await call('/api/riders/' + other.id + '/location', other, point))
        .statusCode,
      200,
    );
    assert.deepEqual(
      (await call('/api/riders/' + rider.id + '/offers', rider)).json(),
      { offers: [] },
    );
    now += 499;
    assert.equal((await call(location, rider, point)).statusCode, 200);
    console.log(
      'PASS: role checks, actor isolation across tokens and paths, operation independence and blocked location writes',
    );

    for (const url of ['/health/live', '/health/ready', '/docs-json'])
      assert.equal((await call(url)).statusCode, 200);
    const placed = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        'idempotency-key': randomUUID(),
        authorization: 'Bearer ' + customer.token,
      },
      payload: {
        restaurant_id: kitchen.id,
        delivery: point,
        items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
      },
    });
    assert.equal(placed.statusCode, 201);
    const { id } = placed.json();
    assert.equal((await deliver(app, success(id))).statusCode, 200);
    console.log(
      'PASS: health, docs, order creation and signed payment work after public rate limiting',
    );
    const path = '/api/admin/metrics';
    const admin = {
      token: await app.get(Tokens).issue({ id: randomUUID(), role: 'ADMIN' }),
    };
    assert.equal((await call(path)).statusCode, 401);
    for (const actor of [rider, customer, kitchen])
      assert.equal((await call(path, actor)).statusCode, 403);
    await call('/unknown/private-canary?secret=private-value');
    await call('/api/orders/' + id + '?private-canary', customer);
    const read = async () => {
      const response = await call(path, admin);
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers['cache-control'], 'no-store');
      for (const privateValue of [
        id,
        rider.id,
        customer.id,
        customer.token,
        admin.token,
        '127.0.0.1',
        '192.0.2.',
        'private-canary',
        'private-value',
        '"lat"',
        '"lng"',
      ])
        assert.ok(!response.body.includes(privateValue));
      return response.json();
    };
    const initial = await read();
    assert.equal(initial.active_streams, 0);
    assert.deepEqual(initial.surge, {
      offered: 0,
      accepted: 0,
      pending: 0,
      expired: 0,
    });
    assert.deepEqual(initial.queue, {
      dispatch_jobs: 0,
      due_dispatch: 0,
      expiry_jobs: 0,
      due_expiry: 0,
      retried_jobs: 0,
      oldest_due_ms: 0,
    });
    const loginRow = initial.http.find(
      (row) => row.operation === 'POST /api/auth/login',
    );
    assert.equal(loginRow.requests, 18);
    assert.equal(loginRow.client_errors, 18);
    assert.equal(loginRow.rate_limited, 6);
    assert.ok(Number.isFinite(loginRow.p95_ms));
    assert.equal(
      initial.http.find((r) => r.operation === 'POST /api/riders/:id/location')
        .rate_limited,
      7,
    );
    console.log(
      'PASS: admin-only metrics, response counters, latency, 429s, privacy and empty queue',
    );

    const database = app.get(Database);
    const change = async (status) =>
      assert.equal(
        (await call('/api/orders/' + id + '/status', kitchen, { status }))
          .statusCode,
        200,
      );
    await change('ACCEPTED');
    await change('READY');
    await db.query(
      "UPDATE dispatch_jobs SET attempts=1, run_at=statement_timestamp()-interval '2 seconds'",
    );
    const due = (await read()).queue;
    assert.equal(due.dispatch_jobs, 1);
    assert.equal(due.due_dispatch, 1);
    assert.equal(due.retried_jobs, 1);
    assert.ok(due.oldest_due_ms >= 2000);
    assert.equal(await new Dispatcher(database).processOne(), true);
    const scheduled = (await read()).queue;
    assert.equal(scheduled.dispatch_jobs, 0);
    assert.equal(scheduled.expiry_jobs, 1);
    assert.equal(scheduled.due_expiry, 0);
    assert.equal(scheduled.oldest_due_ms, 0);
    await app.listen(0, '127.0.0.1');
    const open = streamClient(await app.getUrl());
    const disconnected = await open(id, customer);
    try {
      assert.equal((await disconnected.next()).status, 'READY');
      assert.equal((await read()).active_streams, 1);
    } finally {
      disconnected.abort();
    }
    await until(() => app.get(Metrics).snapshot().active_streams === 0);
    await db.query(
      "UPDATE dispatch_jobs SET run_at=statement_timestamp()-interval '1 second' WHERE kind='EXPIRE_OFFER'",
    );
    const overdue = await read();
    assert.equal(overdue.active_streams, 0);
    assert.equal(overdue.queue.due_expiry, 1);
    assert.equal(overdue.queue.expiry_jobs, 1);
    assert.ok(overdue.queue.oldest_due_ms >= 1000);
    const stream = await open(id, customer);
    try {
      assert.equal((await stream.next()).status, 'READY');
      assert.equal((await read()).active_streams, 1);
      await change('CANCELLED');
      assert.equal((await stream.next()).status, 'CANCELLED');
      assert.equal(await stream.next(), null);
    } finally {
      stream.abort();
    }
    const ended = await read();
    assert.equal(ended.active_streams, 0);
    const streamRow = ended.http.find(
      (r) => r.operation === 'GET /api/orders/:id/track',
    );
    assert.equal(streamRow.requests, 2);
    assert.ok(Number.isFinite(streamRow.p95_ms));
    console.log(
      'PASS: job age, retries, scheduled and overdue expirations, SSE disconnect and terminal cleanup',
    );

    const failure = mock.method(database.db, 'execute', async () => {
      throw new Error('private-canary');
    });
    const unavailable = await call(path, admin);
    failure.mock.restore();
    assert.equal(unavailable.statusCode, 503);
    assert.ok(!unavailable.body.includes('private-canary'));
    assert.equal(
      (await read()).http.find((r) => r.operation === 'GET ' + path)
        .server_errors,
      1,
    );
    await read();
    rejected(await call(path, admin), 1);
    console.log(
      'PASS: queue failure returns sanitized 503, counted server errors and bounded admin reads',
    );

    const base = await app.getUrl();
    const { paths } = await (
      await globalThis.fetch(base + '/docs-json')
    ).json();
    const documented = new Set();
    for (const [url, methods] of Object.entries(paths)) {
      for (const [method, endpoint] of Object.entries(methods)) {
        const response = endpoint.responses['429'];
        if (
          ['/health/live', '/health/ready', '/api/payments/webhook'].includes(
            url,
          )
        ) {
          assert.equal(response, undefined);
          continue;
        }
        const key =
          method.toUpperCase() + ' ' + url.replace(/\{(\w+)\}/g, ':$1');
        assert.ok(response, key);
        const policy = policies.get(key);
        assert.ok(response.description.includes('burst ' + policy.burst + ','));
        assert.ok(response.description.includes(policy.refillMs + ' ms'));
        assert.equal(response.headers['Retry-After'].schema.minimum, 1);
        documented.add(key);
      }
    }
    assert.deepEqual(documented, new Set(policies.keys()));
    assert.deepEqual(paths[path].get.security, [{ bearer: [] }]);
    assert.deepEqual(
      Object.keys(
        paths[path].get.responses[200].content['application/json'].schema
          .example.surge,
      ).sort(),
      Object.keys(initial.surge).sort(),
    );
    assert.ok(
      paths[path].get.responses[200].content['application/json'].schema.example
        .queue,
    );
    const fetchMetrics = () =>
      globalThis.fetch(base + path, {
        headers: { authorization: 'Bearer ' + admin.token },
      });
    const denied = await fetchMetrics();
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get('retry-after'), '1');
    assert.equal(
      (await denied.json()).error.request_id,
      denied.headers.get('x-request-id'),
    );
    now += 1000;
    const restored = await fetchMetrics();
    assert.equal(restored.status, 200);
    assert.equal(
      (await restored.json()).http.find((r) => r.operation === 'GET ' + path)
        .rate_limited,
      2,
    );
    console.log(
      'PASS: OpenAPI policy coverage, webhook and health exemptions, live HTTP retry headers and admin recovery',
    );
  } finally {
    mock.restoreAll();
    await app.close();
  }
}
