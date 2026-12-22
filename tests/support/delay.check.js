import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../../dist/support/delay.js';

test('promise boundary, evidence, active stages and terminal states', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const history = { stage_at: at, payment: 'SUCCEEDED', expired: false };
  const check = (status, changes = {}, h = history) =>
    analyze({
      tracking: {
        status,
        promised_at: at,
        observed_at: '2026-01-01T00:00:00.001Z',
        assigned: false,
        fresh: false,
        ...changes,
      },
      history: h,
    });
  assert.equal(check('ACCEPTED', { observed_at: at }).reason, 'NO_DELAY');
  assert.equal(check('ACCEPTED', { promised_at: null }).reason, 'UNKNOWN');
  assert.equal(
    check('PLACED', { promised_at: null }, { ...history, payment: 'PENDING' })
      .reason,
    'PAYMENT_PENDING',
  );
  assert.equal(check('ACCEPTED').reason, 'RESTAURANT_PREPARATION_DELAY');
  assert.equal(check('READY').reason, 'RIDER_UNAVAILABLE');
  assert.equal(
    check('READY', {}, { ...history, expired: true }).reason,
    'OFFER_TIMEOUT',
  );
  assert.equal(check('READY', { assigned: true }).reason, 'PICKUP_DELAY');
  const stale = check('PICKED_UP', { assigned: true });
  assert.equal(stale.reason, 'DELIVERY_DELAY');
  assert.equal(stale.evidence.location_fresh, false);
  assert.equal(check('READY', {}, null).reason, 'UNKNOWN');
  for (const status of ['DELIVERED', 'CANCELLED'])
    assert.equal(check(status).reason, 'NO_DELAY');
});
