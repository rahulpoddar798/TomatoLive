import process from 'node:process';
import { Database } from '../../dist/database/database.js';
import { runNext } from '../../dist/dispatch/queue.js';

const database = new Database(process.env.DATABASE_URL);
await runNext(database, async (_, job) => {
  process.send(job.orderId);
  // Stay inside the transaction until the test kills this child.
  await new Promise(() => {});
});
