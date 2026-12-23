import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { evaluationConfig } from './blueprint.js';
import {
  accept,
  deliver,
  pickup,
  ping,
  prepare,
} from '../../scripts/simulator/lifecycle.js';

const image = process.argv[2];
assert.ok(
  process.argv.length === 3 ||
    (process.argv.length === 4 && process.argv[3] === '--render'),
);
const render = process.argv[3] === '--render' ? evaluationConfig() : null;
const port = render ? '10000' : '3000';
assert.match(
  image ?? '',
  /^[a-z0-9][a-z0-9._-]*:[a-zA-Z0-9_.-]+$/,
  'Pass a locally built image:tag',
);
const project = 'tomato-rehearsal-' + randomUUID();
const key = () => randomBytes(32).toString('hex');
// Use only throwaway secrets. The simulator signs payments in this process.
process.env.PAYMENT_WEBHOOK_SECRET = key();
const env = {
  ...process.env,
  POSTGRES_PASSWORD: key(),
  JWT_SECRET: key(),
  PORT: '0',
  POSTGRES_PORT: '0',
  ENABLE_EVAL: 'true',
  GEMINI_API_KEY: '',
  ENABLE_BATCHING: 'false',
  ENABLE_SURGE: 'false',
};
const services = { api: { image }, worker: { image } };
if (render) {
  services.db = { mem_limit: '256m', cpus: 0.1 };
  services.api = {
    image,
    command: render.command,
    environment: { ...render.flags, PORT: port },
    mem_limit: '512m',
    cpus: 0.1,
    ports: ['127.0.0.1:0:' + port],
    healthcheck: {
      test: [
        'CMD',
        'node',
        '-e',
        "fetch('http://127.0.0.1:" +
          port +
          render.health +
          "').then(r=>process.exit(r.ok ? 0 : 1)).catch(()=>process.exit(1))",
      ],
      start_period: '100s',
      interval: '10s',
    },
  };
}
const overlay = JSON.stringify({ services });
function docker(args, input) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    input,
    env,
    timeout: 210000,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
const host =
  env.DOCKER_HOST ||
  docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
assert.match(host, /^(npipe|unix):\/\//, 'Local Docker engine required');
const compose = (...args) =>
  docker(
    [
      'compose',
      '--env-file',
      '.env.example',
      '--project-name',
      project,
      '-f',
      'compose.yaml',
      '-f',
      '-',
      ...args,
    ],
    overlay,
  );
const up = (service) =>
  compose(
    'up',
    '-d',
    '--wait',
    '--wait-timeout',
    '180',
    '--no-build',
    '--pull',
    'never',
    service,
  );
const ledger = () =>
  compose(
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    'tomato',
    '-d',
    'tomato',
    '-Atc',
    'SELECT id,hash FROM drizzle.__drizzle_migrations ORDER BY id',
  );
const origin = () => {
  const address = compose('port', 'api', port);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return 'http://' + address;
};
let base;
async function request(path, actor, body, expected = 200, headers = {}) {
  const res = await globalThis.fetch(base + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(10000),
    headers: {
      ...(actor && { authorization: 'Bearer ' + actor.token }),
      ...(body && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(res.status, expected, path + ' returned ' + res.status);
  return res.json();
}
async function health() {
  for (const path of ['/health/live', '/health/ready', '/docs', '/docs-json']) {
    const res = await globalThis.fetch(base + path, {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(10000),
    });
    assert.equal(res.status, 200, path);
    if (path === '/docs-json') {
      const { paths } = await res.json();
      assert.ok(paths['/api/orders/{id}/track']?.get);
      assert.ok(paths['/api/eval/actors']?.post);
    } else await res.text();
  }
}
const filter = 'label=com.docker.compose.project=' + project;
function empty() {
  for (const kind of ['container', 'volume', 'network']) {
    const args = [kind, 'ls', '-q', '--filter', filter];
    if (kind === 'container') args.push('-a');
    assert.equal(docker(args), '', kind + ' left in isolated project');
  }
}
// Only signal the single dispatch child inside this disposable project.
function signalWorker(signal) {
  assert.equal(
    compose(
      'exec',
      '-T',
      'api',
      'node',
      '-e',
      `
    const fs = require('node:fs');
    const ids = fs.readdirSync('/proc').filter(id => {
      if (!/^\\d+$/.test(id)) return false;
      try {
        const argv = fs.readFileSync('/proc/' + id + '/cmdline', 'utf8').split('\\0');
        return argv[1] === '/app/dist/dispatch/worker.js';
      } catch { return false; }
    });
    if (ids.length !== 1) process.exit(1);
    process.kill(Number(ids[0]), '${signal}');
    console.log('ok');
  `,
    ),
    'ok',
  );
}
function assertExit(code) {
  const id = compose('ps', '-a', '-q', 'api');
  assert.match(id, /^[a-f0-9]+$/);
  assert.equal(docker(['wait', id]), String(code));
}
empty();
try {
  docker([
    'run',
    '--rm',
    '--pull',
    'never',
    '--network',
    'none',
    image,
    'sh',
    '-ec',
    'test "$(id -u)" != 0 && test -f dist/main.js && test -f dist/dispatch/worker.js && test ! -e .env && test ! -e .tomato-handoff && test ! -e PROGRESS.md && test ! -e .git',
  ]);
  if (render) {
    const invalid = 'postgresql://test:synthetic@127.0.0.1:1/test';
    assert.throws(
      () =>
        docker([
          'run',
          '--rm',
          '--pull',
          'never',
          '--network',
          'none',
          '-e',
          'DATABASE_URL=' + invalid,
          image,
          ...render.command,
        ]),
      (error) =>
        error.status === 1 &&
        error.stderr.includes('failure: ./database/migrate.js') &&
        !error.stderr.includes('synthetic'),
    );
    console.log(
      'PASS: invalid database connection fails closed without exposing the URL',
    );
  }
  up('db');
  assert.match(compose('port', 'db', '5432'), /^127\.0\.0\.1:\d+$/);
  const migrate = () =>
    compose(
      'run',
      '--rm',
      '--no-deps',
      '--pull',
      'never',
      '-T',
      'api',
      'node',
      'dist/database/migrate.js',
    );
  if (render) up('api');
  else migrate();
  const first = ledger();
  assert.equal(
    first.split(/\r?\n/).length,
    JSON.parse(readFileSync('migrations/meta/_journal.json', 'utf8')).entries
      .length,
  );
  if (render) {
    const started = Date.now();
    compose('stop', '--timeout', '25', 'api');
    assertExit(0);
    console.log('PASS: clean shutdown in', Date.now() - started, 'ms');
    up('api');
  } else migrate();
  assert.equal(ledger(), first);
  console.log(
    'PASS: non-root runtime, private files excluded, fresh install and unchanged ledger on rerun',
  );
  if (!render) {
    up('api');
    up('worker');
  }
  base = origin();
  await health();
  if (render) signalWorker('SIGSTOP');
  else compose('stop', 'worker');
  const near = { lat: 12.97, lng: 77.59 };
  const {
    riders: [rider],
    restaurants: [kitchen],
    customers: [customer],
  } = await request('eval/actors', null, {
    riders: 1,
    restaurants: 1,
    customers: 1,
    rider_capacity: 2,
    near,
  });
  const orders = new Map();
  await prepare(
    request,
    orders,
    customer,
    kitchen,
    { ...near, lat: 12.98 },
    true,
  );
  const [order] = orders.values();
  const support = await request('support/ask', customer, {
    order_id: order.id,
    question: 'Where is my order?',
  });
  assert.equal(support.grounded, true);
  assert.equal(support.source, 'fallback');
  assert.equal(support.status, 'READY');
  console.log(
    'PASS: support verified the current status without a model credential',
  );
  const offers = () => request('riders/' + rider.id + '/offers', rider);
  assert.deepEqual(await offers(), { offers: [] });
  assert.equal(
    compose(
      'exec',
      '-T',
      'db',
      'psql',
      '-U',
      'tomato',
      '-d',
      'tomato',
      '-Atc',
      "SELECT count(*) FROM dispatch_jobs WHERE kind='DISPATCH'",
    ),
    '1',
  );
  console.log(
    'PASS: both probes, docs, actor tokens, signed payment and durable READY job with worker stopped',
  );
  if (render) {
    signalWorker('SIGKILL');
    assertExit(1);
    console.log('PASS: worker loss stops the web service with a nonzero exit');
  } else compose('stop', 'api');
  compose('restart', 'db');
  up('db');
  up('api');
  base = origin();
  await health();
  assert.equal(ledger(), first);
  await ping(request, rider, near);
  if (!render) up('worker');
  let offer;
  for (let i = 0; i < 60 && !offer; i++) {
    const list = await offers();
    assert.ok(list.offers.length <= 1);
    offer = list.offers[0];
    if (!offer) await sleep(250);
  }
  if (!offer) {
    console.error(
      'Offer status counts:',
      compose(
        'exec',
        '-T',
        'db',
        'psql',
        '-U',
        'tomato',
        '-d',
        'tomato',
        '-Atc',
        'SELECT status,count(*) FROM dispatch_offers GROUP BY status',
      ),
    );
  }
  assert.equal(offer?.order_id, order.id);
  await accept(request, rider, order, offer);
  assert.equal(
    compose(
      'exec',
      '-T',
      'db',
      'psql',
      '-U',
      'tomato',
      '-d',
      'tomato',
      '-Atc',
      'SELECT status FROM dispatch_offers',
    ),
    'ACCEPTED',
  );
  try {
    await pickup(base, request, order);
    const motion = await ping(request, rider, { ...near, lat: 12.974 });
    await deliver(request, order, motion);
    assert.ok(order.delivered);
  } finally {
    order.stream?.abort();
  }
  console.log(
    'PASS: database, API and worker restart, original JWT, single offer, live SSE motion, ETA and delivery',
  );
} finally {
  compose('down', '--volumes', '--timeout', '25');
  empty();
  console.log('PASS: disposable containers, volume and network removed');
}
