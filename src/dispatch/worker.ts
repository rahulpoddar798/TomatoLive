import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { readSettings } from '../config/settings.js';
import { Database } from '../database/database.js';
import { Dispatcher } from './dispatch.js';
import { repair } from './repair.js';

const database = new Database(readSettings(process.env).databaseUrl);
const dispatcher = new Dispatcher(database);
// A combined cold start can take longer than the 30-second offer window.
let waitingForApi = process.argv.includes('--wait-for-api');
if (waitingForApi) {
  if (!process.connected) throw new Error('Missing API supervisor');
  process.once('message', (message) => {
    if (message === 'api-listening') waitingForApi = false;
  });
}
let stopping = false;
function stop() {
  stopping = true;
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
process.once('disconnect', stop);

async function run() {
  let initialized = false;
  let failures = 0;
  let nextRepair = 0;
  while (!stopping) {
    try {
      if (!initialized) {
        const result = await database.db.execute(
          sql`SELECT to_regclass('public.dispatch_jobs') AS queue`,
        );
        if (!result.rows[0]?.queue) {
          await sleep(1000);
          continue;
        }
        initialized = true;
        console.log('Dispatch worker ready');
        if (waitingForApi) process.send?.('dispatch-ready');
      }
      if (waitingForApi) {
        await sleep(100);
        continue;
      }
      if (Date.now() >= nextRepair) {
        nextRepair = Date.now() + 15000;
        try {
          const restored = await repair(database);
          if (restored) console.log('Restored dispatch jobs', restored);
        } catch {
          console.warn('Dispatch repair failed, retrying on next interval');
        }
      }
      const worked = await dispatcher.processOne(console.warn);
      failures = 0;
      if (!worked) await sleep(200);
    } catch {
      // The transaction has rolled back. Back off without logging query parameters.
      failures++;
      if (failures === 1 || failures % 10 === 0)
        console.error('Dispatch transaction failed, retrying');
      await sleep(Math.min(2000, 100 * 2 ** Math.min(failures, 5)));
    }
  }
}

try {
  await run();
} finally {
  await database.onApplicationShutdown();
  console.log('Dispatch worker stopped');
  // The disconnect listener otherwise keeps a forked worker alive after SIGTERM.
  if (process.connected) process.disconnect();
}
