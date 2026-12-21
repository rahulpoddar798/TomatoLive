import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Buffer } from 'node:buffer';
import { createHmac, randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { PaymentVerifier } from '../../dist/payments/verifier.js';

const key = randomBytes(32).toString('hex');
const verifier = new PaymentVerifier(key);
const now = 1800000000;
const bytes = Buffer.from(' { "id": "café" }\r\n');
function sign(t, secret = key) {
  const signature = createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(t + '.'), bytes]))
    .digest('hex');
  return 't=' + t + ',v1=' + signature;
}

test('requires a configured webhook key', () => {
  for (const invalid of [undefined, '', '  ', 'REPLACE_WITH_WEBHOOK_HEX'])
    assert.throws(() => new PaymentVerifier(invalid));
});
test('authenticates original bytes within the inclusive five-minute window', () => {
  for (const offset of [-300, 0, 300])
    verifier.verify(sign(now + offset), bytes, now);
  for (const offset of [-301, 301])
    assert.throws(
      () => verifier.verify(sign(now + offset), bytes, now),
      UnauthorizedException,
    );
});
test('rejects altered bytes, timestamp, forgery and malformed or repeated headers', () => {
  const valid = sign(now);
  for (const header of [
    undefined,
    '',
    [valid],
    valid + ',' + valid,
    valid.slice(0, -1),
    valid + '0',
    valid.slice(0, -1) + 'g',
    sign(now, 'wrong'),
    valid.replace(String(now), String(now + 1)),
    sign(now + 0.5),
    sign('0' + now),
    valid.replace('v1', 'v2'),
  ])
    assert.throws(
      () => verifier.verify(header, bytes, now),
      UnauthorizedException,
    );
  for (const body of [
    undefined,
    Buffer.from(JSON.stringify(JSON.parse(bytes))),
    Buffer.from(bytes.toString().replace('café', 'cafe')),
  ])
    assert.throws(
      () => verifier.verify(valid, body, now),
      UnauthorizedException,
    );
});
