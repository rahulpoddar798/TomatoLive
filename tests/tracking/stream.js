import assert from 'node:assert/strict';

import { TextDecoder } from 'node:util';
import { Buffer } from 'node:buffer';
import { SignJWT } from 'jose';
import process from 'node:process';

export function streamClient(base) {
  return async (id, user, expected = 200) => {
    const abort = new globalThis.AbortController();
    const response = await globalThis.fetch(
      base + '/api/orders/' + id + '/track',
      {
        headers: user ? { authorization: 'Bearer ' + user.token } : {},
        signal: globalThis.AbortSignal.any([
          abort.signal,
          globalThis.AbortSignal.timeout(45000),
        ]),
      },
    );
    assert.equal(response.status, expected);
    if (expected !== 200) {
      assert.equal(
        (await response.json()).error.request_id,
        response.headers.get('x-request-id'),
      );
      return;
    }
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    assert.match(response.headers.get('cache-control'), /no-store/);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    async function next() {
      while (!buffer.includes('\n\n')) {
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
      const boundary = buffer.indexOf('\n\n');
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (frame.startsWith(':')) return 'heartbeat';
      assert.match(frame, /^event: tracking\ndata: /);
      return JSON.parse(frame.split('data: ')[1]);
    }
    return { next, abort: () => abort.abort() };
  };
}

export async function shortSession(id) {
  return {
    token: await new SignJWT({ role: 'CUSTOMER' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('tomato-live')
      .setAudience('tomato-live-api')
      .setSubject(id)
      .setIssuedAt()
      .setExpirationTime('3s')
      .sign(Buffer.from(process.env.JWT_SECRET, 'hex')),
  };
}
