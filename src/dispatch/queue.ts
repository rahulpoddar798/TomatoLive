import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import { dispatchJobs, orders } from '../database/schema.js';
import type { Database } from '../database/database.js';

export type Tx = Parameters<Parameters<Database['db']['transaction']>[0]>[0];
type Job = typeof dispatchJobs.$inferSelect;
type Handler = (tx: Tx, job: Job, restaurantId: string) => Promise<void>;

// The claim, deletion and all resulting writes commit together. Rollback restores the job.
export async function runNext(
  database: Database,
  handle: Handler,
  target?: string,
  claimed?: (job: Job) => void,
) {
  return database.db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(dispatchJobs)
      .where(
        and(
          target ? eq(dispatchJobs.id, target) : undefined,
          lte(dispatchJobs.runAt, sql`statement_timestamp()`),
        ),
      )
      .orderBy(asc(dispatchJobs.runAt), asc(dispatchJobs.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return false;
    claimed?.(job);
    const [order] = await tx
      .select({
        status: orders.status,
        payment: orders.paymentStatus,
        restaurantId: orders.restaurantId,
      })
      .from(orders)
      .where(eq(orders.id, job.orderId))
      .for('update');
    await tx.delete(dispatchJobs).where(eq(dispatchJobs.id, job.id));
    if (order?.status === 'READY' && order.payment === 'SUCCEEDED')
      await handle(tx, job, order.restaurantId);
    return true;
  });
}

export const delaySeconds = (attempts: number) =>
  Math.min(15, 2 ** Math.min(4, attempts + 1));

function transient(error: unknown): boolean {
  for (
    let depth = 0;
    depth < 5 && error instanceof Error;
    depth++, error = error.cause
  ) {
    if ('code' in error && (error.code === '40001' || error.code === '40P01'))
      return true;
  }
  return false;
}

export async function recoverableClaim(
  database: Database,
  handle: Handler,
  warn: (message: string) => void,
) {
  let target: string | undefined;
  for (let retry = 0; ; retry++) {
    let claim: Job | undefined;
    try {
      return await runNext(database, handle, target, (job) => {
        claim = job;
      });
    } catch (error) {
      if (!claim) throw error;
      const { id, attempts } = claim;
      if (retry < 2 && transient(error)) {
        target = id;
        await sleep(25 * (retry + 1));
        continue;
      }
      // Rollback has released the claim. A different worker may already own it.
      const seconds = delaySeconds(attempts);
      const delayed = await database.db.execute(sql`
 UPDATE dispatch_jobs SET attempts=attempts+1,run_at=clock_timestamp()+${seconds}::int*interval '1 second'
 WHERE id IN (SELECT id FROM dispatch_jobs WHERE id=${id} AND attempts=${attempts}
 AND run_at<=statement_timestamp() FOR UPDATE SKIP LOCKED) RETURNING id`);
      if (delayed.rows.length)
        warn(`Dispatch job ${id} delayed ${seconds}s after failure`);
      return true;
    }
  }
}
