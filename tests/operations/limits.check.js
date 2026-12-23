import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RateLimits, policies } from '../../dist/operations/limits.js';

test('burst, partial refill, ceiling and exact boundary without extending waits', () => {
  let now = 0;
  const limit = new RateLimits(2, () => now);
  const p = policies.get('POST /api/auth/login');
  for (let i = 0; i < 10; i++) assert.equal(limit.take(p, 'a'), 0);
  assert.equal(limit.take(p, 'a'), 6);
  now = 3999;
  assert.equal(limit.take(p, 'a'), 3);
  now = 5999;
  assert.equal(limit.take(p, 'a'), 1);
  now = 6000;
  assert.equal(limit.take(p, 'a'), 0);
  assert.equal(limit.take(p, 'a'), 6);
  now = 66000;
  for (let i = 0; i < 10; i++) assert.equal(limit.take(p, 'a'), 0);
  assert.equal(limit.take(p, 'a'), 6);
});

test('identities and operations are independent even with identical settings', () => {
  const limit = new RateLimits(2, () => 0);
  const a = policies.get('POST /api/riders/:id/offers/:offerId/accept');
  const b = policies.get('POST /api/riders/:id/offers/:offerId/reject');
  for (let i = 0; i < a.burst; i++) assert.equal(limit.take(a, 'rider'), 0);
  assert.equal(limit.take(a, 'rider'), 1);
  assert.equal(limit.take(a, 'other'), 0);
  assert.equal(limit.take(b, 'rider'), 0);
});

test('full map preserves active buckets and expires the oldest idle identity first', () => {
  let now = 0;
  const limit = new RateLimits(2, () => now);
  const policy = { burst: 2, refillMs: 1000, by: 'ip' };
  assert.equal(limit.take(policy, 'a'), 0);
  assert.equal(limit.take(policy, 'b'), 0);
  now = 500;
  assert.equal(limit.take(policy, 'a'), 0);
  assert.equal(limit.take(policy, 'c'), 2);
  assert.equal(limit.take(policy, 'a'), 1);
  now = 2000;
  assert.equal(limit.take(policy, 'c'), 0);
  assert.equal(limit.take(policy, 'd'), 1);
  now = 2500;
  assert.equal(limit.take(policy, 'd'), 0);
});

test('two minutes of polling, pings, 300 creates and status changes fit a single actor per role', () => {
  let now = 0;
  const limit = new RateLimits(10, () => now);
  for (; now < 120000; now += 100) {
    const admit = (key) =>
      assert.equal(limit.take(policies.get(key), 'one'), 0);
    admit('GET /api/riders/:id/offers');
    if (now % 5000 === 0) admit('POST /api/riders/:id/location');
    if (now % 400 === 0) {
      admit('POST /api/orders');
      admit('POST /api/orders/:id/status');
      admit('POST /api/orders/:id/status');
    }
  }
});
