import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Metrics } from '../../dist/operations/metrics.js';

test('recent latency uses the last 256 observations while totals are cumulative', () => {
  const metrics = new Metrics();
  for (let i = 0; i < 300; i++)
    metrics.completed(
      'GET',
      '/api/auth/me',
      i === 0 ? 429 : i === 1 ? 503 : 200,
      300 - i,
    );
  assert.deepEqual(metrics.snapshot().http, [
    {
      operation: 'GET /api/auth/me',
      requests: 300,
      client_errors: 1,
      server_errors: 1,
      rate_limited: 1,
      samples: 256,
      p95_ms: 244,
    },
  ]);
});
test('unknown URLs share a single label and SSE duration ends at stream opening', () => {
  const metrics = new Metrics();
  for (let i = 0; i < 1000; i++)
    metrics.completed('GET', '/unknown/' + i, 404, 1);
  const close = metrics.opened(25);
  assert.equal(metrics.snapshot().active_streams, 1);
  close();
  metrics.completed('GET', '/api/orders/:id/track', 200, 60000);
  const { active_streams, http } = metrics.snapshot();
  assert.equal(active_streams, 0);
  assert.equal(http.length, 2);
  assert.equal(http[0].operation, 'OTHER');
  assert.equal(http[0].requests, 1000);
  assert.equal(http[1].requests, 1);
  assert.equal(http[1].p95_ms, 25);
});
