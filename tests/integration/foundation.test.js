import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout, clearTimeout } from 'node:timers';
import { URL } from 'node:url';
import request from 'supertest';

let server;
let http;

// Cold Node imports can be slow on Windows. Keep ordinary HTTP test timeouts unchanged.
const startupTimeout = 45_000;
const bootTestTimeout = startupTimeout + 15_000;

// Run Nest in the same Node runtime as production, outside Jest's VM.
async function startServer(unavailable = false) {
  const child = fork(
    new URL('../support/server.js', import.meta.url),
    unavailable ? ['unavailable'] : [],
    {
      silent: true,
      execArgv: [],
    },
  );
  const lines = [];
  child.stdout.on('data', (chunk) => lines.push(chunk.toString()));
  child.stderr.on('data', (chunk) => lines.push(chunk.toString()));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('HTTP server startup timed out'));
    }, startupTimeout);
    child.once('message', (address) => {
      clearTimeout(timer);
      resolve(address);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('HTTP server exited during startup with code ' + code));
    });
  });
  return {
    client: request(url),
    async close() {
      const stopped = once(child, 'exit');
      child.disconnect();
      const [code] = await stopped;
      expect(code).toBe(0);
      return lines.join('');
    },
  };
}

beforeAll(async () => {
  server = await startServer();
  http = server.client;
}, bootTestTimeout);

afterAll(async () => {
  await server?.close();
});

it('serves a public API index without changing the OpenAPI contract or access controls', async () => {
  const page = await http
    .get('/')
    .expect(200)
    .expect('Content-Type', /^text\/html/)
    .expect('Content-Security-Policy', /default-src 'none'/);
  expect(page.text).toContain('<h1>Tomato Live</h1>');
  expect(page.text).not.toMatch(/<script|https?:\/\//i);
  const paths = [...page.text.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  expect(paths.sort()).toEqual(['/docs', '/docs-json', '/health/ready']);
  for (const path of paths) await http.get(path).expect(200);
  const { body } = await http.get('/docs-json').expect(200);
  expect(body.paths['/']).toBeUndefined();
  await http.get('/api/auth/me').expect(401);
});

it('checks PostGIS readiness over HTTP', async () => {
  await http.get('/health/ready').expect(200, { status: 'ready' });
});

it(
  'keeps liveness independent when the database is unreachable and correlates safe logs',
  async () => {
    const isolated = await startServer(true);
    let response, logs;
    try {
      await isolated.client
        .get('/health/live')
        .expect('Cache-Control', 'no-store')
        .expect(200, { status: 'ok' });
      response = await isolated.client
        .get('/health/ready?test=canary')
        .set('Authorization', 'Bearer canary')
        .set('Cookie', 'test=canary')
        .expect(503);
      expect(response.body).toEqual({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Service Unavailable',
          request_id: response.headers['x-request-id'],
        },
      });
      await isolated.client
        .post('/missing')
        .send({ value: 'canary' })
        .expect(404);
    } finally {
      logs = await isolated.close();
    }
    expect(logs).not.toContain('canary');
    const logged = logs
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    expect(logged).toContainEqual(
      expect.objectContaining({
        reqId: response.headers['x-request-id'],
        status: 503,
        msg: 'request completed',
      }),
    );
  },
  bootTestTimeout,
);

it('uses fresh IDs for successes and errors, ignoring client-supplied values', async () => {
  const ok = await http
    .get('/health/live')
    .set('X-Request-Id', 'client')
    .expect(200);
  const fail = await http
    .get('/missing')
    .set('X-Request-Id', 'client')
    .expect(404);
  for (const res of [ok, fail]) {
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  }
  expect(fail.headers['x-request-id']).not.toEqual(ok.headers['x-request-id']);
  expect(fail.body.error).toMatchObject({
    code: 'NOT_FOUND',
    request_id: fail.headers['x-request-id'],
  });
});

it('normalizes malformed JSON without echoing input', async () => {
  const res = await http
    .post('/missing')
    .type('json')
    .send('{"canary":')
    .expect(400);
  expect(res.body.error.code).toBe('BAD_REQUEST');
  expect(res.text).not.toContain('canary');
});

it('serves the Swagger page, assets and documented responses', async () => {
  const page = await http.get('/docs').expect(200);
  expect(page.text).toContain('swagger-ui');
  const assets = [...page.text.matchAll(/(?:href|src)="([^"]+\.(?:css|js))"/g)];
  expect(assets.length).toBeGreaterThanOrEqual(3);
  for (const [, path] of assets) {
    const url = new URL(path, 'http://localhost/docs');
    await http.get(url.pathname).expect(200);
  }
  const { body } = await http.get('/docs-json').expect(200);
  expect(body.openapi).toMatch(/^3\./);
  expect(body.paths['/health/live'].get.responses['200']).toBeDefined();
  expect(body.paths['/health/ready'].get.responses['503']).toBeDefined();
});
