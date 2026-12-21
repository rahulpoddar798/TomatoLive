import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { readSettings } from '../config/settings.js';
import { Database } from '../database/database.js';
import { Dispatcher } from './dispatch.js';

const database = new Database(readSettings(process.env).databaseUrl);
const dispatcher = new Dispatcher(database);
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
      }
      const worked = await dispatcher.processOne();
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
}
