import { fork } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function until(check, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await sleep(50);
  } while (Date.now() < end);
  assert.fail('Timed out waiting for worker');
}

function spawnWorker(databaseUrl, script = 'dist/dispatch/worker.js') {
  return fork(script, [], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    execArgv: [],
    silent: true,
  });
}

export async function interrupt(databaseUrl, check, script) {
  const child = spawnWorker(databaseUrl, script);
  const exit = once(child, 'exit');
  let claimed;
  child.once('message', (id) => {
    claimed = id;
  });
  try {
    await check(() => claimed);
    assert.ok(child.kill('SIGKILL'));
  } finally {
    if (!child.killed) child.kill('SIGKILL');
    const [code, signal] = await exit;
    assert.ok(
      signal === 'SIGKILL' || (process.platform === 'win32' && code !== 0),
    );
  }
}

export async function withWorker(databaseUrl, check) {
  const child = spawnWorker(databaseUrl);
  const exit = once(child, 'exit');
  let output = '',
    errors = '';
  child.stdout.on('data', (data) => {
    output += data;
  });
  child.stderr.on('data', (data) => {
    errors += data;
  });
  try {
    await until(() => output.includes('Dispatch worker ready'), 30000);
    await check();
  } finally {
    if (child.connected) child.disconnect();
    const timer = globalThis.setTimeout(() => child.kill(), 10000);
    try {
      assert.deepEqual(await exit, [0, null]);
      assert.match(output, /Dispatch worker stopped/);
      assert.equal(errors, '');
    } finally {
      globalThis.clearTimeout(timer);
    }
  }
}
