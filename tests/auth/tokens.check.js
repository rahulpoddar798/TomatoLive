import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { Tokens } from '../../dist/auth/tokens.js';

const key = randomBytes(32);
const tokens = new Tokens(key.toString('hex'));
test('requires an independent signing secret', () => {
  for (const value of [undefined, '', 'abc', 'z'.repeat(64)])
    assert.throws(() => new Tokens(value));
});
test('authenticates all four roles and rejects a different signing key', async () => {
  const other = new Tokens(randomBytes(32).toString('hex'));
  for (const role of ['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN']) {
    const actor = { id: randomUUID(), role };
    const token = await tokens.issue(actor);
    assert.deepEqual(await tokens.verify(token), actor);
    await assert.rejects(other.verify(token));
  }
});
test('rejects malformed, expired and invalid claims', async () => {
  await assert.rejects(tokens.verify('malformed'));
  const now = Math.floor(Date.now() / 1000);
  for (const overrides of [
    { iss: 'foreign' },
    { aud: 'foreign' },
    { role: 'OWNER' },
    { sub: 'bad' },
    { exp: now - 1 },
    { exp: undefined },
    { iat: now + 3600 },
  ]) {
    const token = await new SignJWT({
      role: 'ADMIN',
      sub: randomUUID(),
      iss: 'tomato-live',
      aud: 'tomato-live-api',
      iat: now,
      exp: now + 3600,
      ...overrides,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(key);
    await assert.rejects(tokens.verify(token));
  }
});
