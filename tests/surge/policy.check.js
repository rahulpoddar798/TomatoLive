import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  noMatchDelay,
  surgeSettings,
  underPressure,
} from '../../dist/dispatch/surge.js';

const enabled = surgeSettings({ ENABLE_SURGE: 'true' });
test('surge is opt-in and a larger existing radius remains valid while disabled', () => {
  const off = surgeSettings({});
  assert.deepEqual(off, {
    enabled: false,
    radius: 5000,
    maximum: 8000,
    minimum: 3,
    retryCap: 5,
  });
  assert.equal(underPressure(off, 10, 0), false);
  assert.equal(surgeSettings({ DISPATCH_RADIUS_METERS: '9000' }).radius, 9000);
});
test('invalid surge settings fail before processing jobs', () => {
  for (const [key, values] of Object.entries({
    ENABLE_SURGE: ['', 'yes', 'TRUE'],
    SURGE_MIN_WAITING: ['0', '-1', '1.5', '9007199254740992'],
    SURGE_RADIUS_METERS: ['5000', '4999', '0', '8e3', ''],
    SURGE_RETRY_CAP_SECONDS: ['3', '16', '-5', '4.5'],
  }))
    for (const value of values)
      assert.throws(
        () => surgeSettings({ ENABLE_SURGE: 'true', [key]: value }),
        new RegExp(key),
      );
});
test('local pressure needs the minimum and a strict slot deficit', () => {
  assert.equal(underPressure(enabled, 2, 0), false);
  assert.equal(underPressure(enabled, 3, 3), false);
  assert.equal(underPressure(enabled, 3, 4), false);
  assert.equal(underPressure(enabled, 3, 2), true);
  const custom = surgeSettings({
    ENABLE_SURGE: 'true',
    SURGE_MIN_WAITING: '1',
    DISPATCH_RADIUS_METERS: '2000',
    SURGE_RADIUS_METERS: '3000',
  });
  assert.equal(underPressure(custom, 1, 0), true);
  assert.equal(custom.maximum, 3000);
});
test('only pressure caps dispatch retries, with no change to transaction retries', () => {
  const sequence = (policy, pressure) =>
    [0, 1, 2, 3, 100].map((n) => noMatchDelay(policy, pressure, n));
  assert.deepEqual(sequence(enabled, true), [2, 4, 5, 5, 5]);
  assert.deepEqual(sequence(enabled, false), [2, 4, 8, 15, 15]);
  assert.deepEqual(sequence(surgeSettings({}), true), [2, 4, 8, 15, 15]);
  assert.deepEqual(
    sequence(
      surgeSettings({ ENABLE_SURGE: 'true', SURGE_RETRY_CAP_SECONDS: '6' }),
      true,
    ),
    [2, 4, 6, 6, 6],
  );
});
