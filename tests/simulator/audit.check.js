import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  auditOffers,
  timings,
  cutoff,
  misses,
} from '../../scripts/simulator/audit.js';

test('arrival cutoff excludes later confirmations and enforces drain', () => {
  const order = {
    submitted: 120099,
    created: 120100,
    ready: 120110,
    assigned: 121000,
    picked: 122000,
    confirmed: 180100,
  };
  assert.deepEqual(cutoff([order], 100), {
    at_cutoff: {
      submitted: 1,
      created: 0,
      ready: 0,
      assigned: 0,
      picked: 0,
      confirmed: 0,
    },
    drain_ms: 60000,
  });
  assert.throws(
    () => cutoff([{ ...order, submitted: 120100 }], 100),
    /arrival/,
  );
  assert.throws(() => cutoff([{ ...order, confirmed: 180101 }], 100), /Drain/);
});
test('timing thresholds are advisory and exclusive', () => {
  assert.deepEqual(
    misses({
      ready_to_first_offer: timings([1999]),
      accept: timings([300]),
      location: timings([201]),
      tracking: timings([999]),
    }),
    ['accept', 'location'],
  );
});

const rider = { id: 'r', capacity: 2 };
const orders = new Map([
  ['a', { rider }],
  ['b', { rider }],
]);
const a = {
  id: 'a',
  rider: 'r',
  slot: 1,
  start: 0,
  deadline: 30000000,
  accepted: 5,
  end: 20,
  status: 'COMPLETED',
};
const b = {
  ...a,
  id: 'b',
  start: 20,
  deadline: 30000020,
  accepted: 21,
  end: 30,
};
const check = (rows) => auditOffers(rows, orders, [rider]);

test('slot release permits immediate reuse and distinct slots can overlap', () => {
  assert.deepEqual(check([b, a]), {
    assignments: 2,
    expired: 0,
    peak_slots: 1,
    reused_slots: 1,
  });
  assert.equal(
    check([
      { ...a, end: 25 },
      { ...b, slot: 2 },
    ]).peak_slots,
    2,
  );
});
test('rejects overlap even for subsequently completed reservations', () => {
  assert.throws(() => check([{ ...a, end: 21 }, b]), /Overlapping slot/);
  assert.throws(() => check([a, { ...a, slot: 2 }]), /Overlapping order/);
  assert.throws(() => check([a, { ...b, slot: 3 }]), /Unprovisioned/);
});
test('rejects duplicate, missing, unclosed or late assignments', () => {
  assert.throws(() => check([a, { ...b, id: 'a' }]), /Double/);
  assert.throws(() => check([a]), /Missing/);
  assert.throws(() => check([a, { ...b, end: null }]), /Invalid reservation/);
  assert.throws(
    () => check([a, { ...b, accepted: b.deadline, end: b.deadline }]),
    /Late/,
  );
});
test('p95 uses nearest rank and rejects absent measurements', () => {
  assert.equal(
    timings(Array.from({ length: 20 }, (_, i) => 20 - i)).p95_ms,
    19,
  );
  assert.throws(() => timings([]));
  assert.throws(() => timings([null]));
});
