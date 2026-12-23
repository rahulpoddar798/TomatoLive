import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { supervise } from '../../dist/render.js';

function fixture() {
  const host = new EventEmitter();
  host.env = {
    DATABASE_URL: 'local',
    JWT_SECRET: 'dummy',
    PAYMENT_WEBHOOK_SECRET: 'dummy',
    GEMINI_API_KEY: 'dummy',
    ENABLE_SURGE: 'true',
    PORT: '10000',
  };
  const children = [];
  supervise(host, (url, args, options) => {
    const child = new EventEmitter();
    child.args = args;
    child.messages = [];
    child.send = (message) => child.messages.push(message);
    child.path = url.pathname.split('/').pop();
    child.options = options;
    child.signals = [];
    child.kill = (signal) => child.signals.push(signal);
    children.push(child);
    return child;
  });
  return { host, children };
}

test('migration and worker readiness gate the API and isolate credentials', () => {
  const { host, children } = fixture();
  assert.deepEqual(
    children.map((c) => c.path),
    ['migrate.js'],
  );
  const [migration] = children;
  assert.equal(migration.options.stdio[2], 'ignore');
  migration.emit('exit', 0);
  assert.deepEqual(
    children.map((c) => c.path),
    ['migrate.js', 'worker.js'],
  );
  const worker = children[1];
  for (const child of children) {
    assert.equal(child.options.env.DATABASE_URL, 'local');
    for (const key of [
      'JWT_SECRET',
      'PAYMENT_WEBHOOK_SECRET',
      'GEMINI_API_KEY',
    ])
      assert.ok(!(key in child.options.env));
  }
  assert.equal(worker.options.env.ENABLE_SURGE, 'true');
  worker.emit('message', 'dispatch-ready');
  assert.equal(children[2].path, 'main.js');
  assert.deepEqual(children[2].options.env, host.env);
  assert.deepEqual(worker.args, ['--wait-for-api']);
  assert.deepEqual(worker.messages, []);
  children[2].emit('message', 'api-listening');
  assert.deepEqual(worker.messages, ['api-listening']);
  host.emit('SIGTERM');
  host.emit('SIGINT');
  assert.deepEqual(
    children.map((c) => c.signals),
    [[], ['SIGTERM'], ['SIGTERM']],
  );
  worker.emit('exit', 0);
  assert.equal(host.exitCode, undefined);
});

test('failed migration, early shutdown and invalid readiness never start an API', () => {
  const failed = fixture();
  failed.children[0].emit('exit', 1);
  assert.equal(failed.host.exitCode, 1);
  assert.equal(failed.children.length, 1);
  const stopped = fixture();
  stopped.host.emit('SIGTERM');
  stopped.children[0].emit('exit', 0);
  assert.equal(stopped.children.length, 1);
  const invalid = fixture();
  invalid.children[0].emit('exit', 0);
  invalid.children[1].emit('message', 'unknown');
  assert.equal(invalid.host.exitCode, 1);
  assert.equal(invalid.children.length, 2);
});

test('startup timeout stops migration and a forced shutdown cannot pass as clean', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = fixture();
  t.mock.timers.tick(120000);
  assert.equal(waiting.host.exitCode, 1);
  assert.deepEqual(waiting.children[0].signals, ['SIGTERM']);
  waiting.children[0].emit('exit', 0);
  assert.equal(waiting.children.length, 1);
  const stuck = fixture();
  stuck.host.emit('SIGTERM');
  t.mock.timers.tick(20000);
  assert.equal(stuck.host.exitCode, 1);
  assert.deepEqual(stuck.children[0].signals, ['SIGTERM', 'SIGKILL']);
});

test('loss of either long-running process stops the other and fails the container', () => {
  for (const index of [1, 2]) {
    const { host, children } = fixture();
    children[0].emit('exit', 0);
    children[1].emit('message', 'dispatch-ready');
    children[index].emit('exit', 0);
    assert.equal(host.exitCode, 1);
    assert.deepEqual(children[3 - index].signals, ['SIGTERM']);
    assert.deepEqual(children[index].signals, []);
  }
});
