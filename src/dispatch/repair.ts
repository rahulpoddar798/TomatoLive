import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';

// With the partial unique index, READY orders have at most one active offer.
const missing = sql`
 FROM orders o LEFT JOIN dispatch_offers a ON a.order_id=o.id AND a.status IN ('PENDING','ACCEPTED')
 WHERE o.status='READY' AND o.payment_status='SUCCEEDED' AND
 ((a.id IS NULL AND NOT EXISTS (SELECT 1 FROM dispatch_jobs j WHERE j.kind='DISPATCH' AND j.order_id=o.id))
 OR (a.status='PENDING' AND NOT EXISTS (SELECT 1 FROM dispatch_jobs j WHERE j.kind='EXPIRE_OFFER' AND j.offer_id=a.id AND j.order_id=o.id)))`;

export function repair(database: Database) {
  return database.db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(sql`
 SELECT o.id ${missing} ORDER BY o.created_at,o.id LIMIT 50 FOR UPDATE OF o SKIP LOCKED`);
    if (!locked.rows.length) return 0;
    // Recheck in a fresh snapshot after acquiring the same locks as the dispatcher.
    const ids = sql.join(
      locked.rows.map((row) => sql`${row.id}`),
      sql`,`,
    );
    const result = await tx.execute(sql`
 INSERT INTO dispatch_jobs(kind,order_id,offer_id,run_at)
 SELECT (CASE WHEN a.id IS NULL THEN 'DISPATCH' ELSE 'EXPIRE_OFFER' END)::job_kind,
 o.id,a.id,coalesce(a.expires_at,statement_timestamp()) ${missing} AND o.id IN (${ids}) RETURNING id`);
    return result.rows.length;
  });
}
