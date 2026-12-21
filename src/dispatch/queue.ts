import { asc, eq, lte, sql } from 'drizzle-orm';
import { dispatchJobs, orders } from '../database/schema.js';
import type { Database } from '../database/database.js';

export type Tx = Parameters<Parameters<Database['db']['transaction']>[0]>[0];
type Job = typeof dispatchJobs.$inferSelect;
type Handler = (tx: Tx, job: Job, restaurantId: string) => Promise<void>;

// The claim, deletion and all resulting writes commit together. Rollback restores the job.
export async function runNext(database: Database, handle: Handler) {
  return database.db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(dispatchJobs)
      .where(lte(dispatchJobs.runAt, sql`statement_timestamp()`))
      .orderBy(asc(dispatchJobs.runAt), asc(dispatchJobs.id))
      .limit(1)
      .for('update', { skipLocked: true });
    if (!job) return false;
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
