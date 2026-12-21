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

export async function withWorker(databaseUrl, check) {
  const child = fork('dist/dispatch/worker.js', [], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    execArgv: [],
    silent: true,
  });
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
