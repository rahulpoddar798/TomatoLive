import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batchSettings, plan } from '../../dist/dispatch/batching.js';

const config = batchSettings({ ENABLE_BATCHING: 'true', ETA_SPEED_KMH: '36' });
const a = { id: 'a', meters: 500 },
  b = { id: 'b', meters: 1000 };

test('disabled by default and invalid limits fail at startup', () => {
  assert.equal(plan(batchSettings({}), a, b, 500), null);
  assert.equal(config.maxExtra, 300);
  assert.throws(
    () => batchSettings({ ENABLE_BATCHING: '1' }),
    /ENABLE_BATCHING/,
  );
  for (const value of ['', '-1', '3.5', '3601', 'nan'])
    assert.throws(
      () => batchSettings({ BATCH_MAX_DETOUR_SECONDS: value }),
      /BATCH_MAX/,
    );
});
test('same pickup selects shortest valid ordering independently of acceptance order', () => {
  const route = { first: 'a', second: 'b', meters: 1000, extra: 60 };
  assert.deepEqual(plan(config, a, b, 500), route);
  assert.deepEqual(plan(config, b, a, 500), route);
  assert.equal(plan(config, a, a, 0), null);
  assert.equal(plan(config, { ...a, id: 'z' }, a, 0).first, 'a');
});
test('handoff and ceiling count against the inclusive extra-time limit', () => {
  assert.equal(plan({ ...config, maxExtra: 61 }, a, b, 500.1).extra, 61);
  assert.equal(plan({ ...config, maxExtra: 60 }, a, b, 500.1), null);
  assert.equal(plan({ ...config, maxExtra: 59 }, a, b, 500), null);
  assert.equal(
    plan(config, { ...a, meters: 3000 }, { ...b, meters: 3000 }, 6000),
    null,
  );
});
