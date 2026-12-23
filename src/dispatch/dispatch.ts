import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { dispatchJobs, orderEvents } from '../database/schema.js';
import { candidates } from '../location/availability.js';
import { runNext, recoverableClaim, type Tx } from './queue.js';
import {
  noMatchDelay,
  surgeSettings,
  underPressure,
  zoneCounts,
} from './surge.js';

export async function eligible(
  tx: Tx,
  riderId: string,
  restaurantId: string,
  radius: number,
) {
  const result = await tx.execute(sql`
 WITH locked AS MATERIALIZED (
 SELECT last_seen_at,position,pickup FROM rider_locations JOIN restaurants ON restaurants.id=${restaurantId}
 WHERE rider_id=${riderId} FOR SHARE OF rider_locations
 )
 SELECT 1 FROM locked WHERE last_seen_at>clock_timestamp()-interval '60 seconds'
 AND ST_Distance(position::geography,pickup::geography)<=${radius}`);
  return result.rows.length === 1;
}

export async function timeline(
  tx: Tx,
  orderId: string,
  kind: string,
  actorId?: string,
) {
  await tx.insert(orderEvents).values({
    orderId,
    kind,
    actorId: actorId ?? null,
    previousStatus: 'READY',
    status: 'READY',
  });
}

export class Dispatcher {
  private readonly policy = surgeSettings(process.env);
  constructor(private readonly database: Database) {}
  processOne(warn?: (message: string) => void) {
    const handle: Parameters<typeof runNext>[1] = async (
      tx,
      job,
      restaurantId,
    ) => {
      const { orderId } = job;
      if (job.kind === 'EXPIRE_OFFER') {
        // Timeout jobs can outlive an offer. Never close its replacement.
        const expired =
          await tx.execute(sql`UPDATE dispatch_offers SET status='EXPIRED',closed_at=clock_timestamp()
 WHERE order_id=${orderId} AND id=${job.offerId} AND status='PENDING' AND expires_at<=clock_timestamp()
 RETURNING id`);
        if (expired.rows.length) {
          await timeline(tx, orderId, 'OFFER_EXPIRED');
          await tx.insert(dispatchJobs).values({ orderId, kind: 'DISPATCH' });
        } else {
          await tx.execute(sql`
 INSERT INTO dispatch_jobs(kind,order_id,offer_id,run_at)
 SELECT 'EXPIRE_OFFER',order_id,id,expires_at FROM dispatch_offers o
 WHERE o.order_id=${orderId} AND o.id=${job.offerId} AND status='PENDING'
 AND NOT EXISTS (SELECT 1 FROM dispatch_jobs WHERE offer_id=o.id)`);
        }
        return;
      }
      const active = await tx.execute(
        sql`SELECT id FROM dispatch_offers WHERE order_id=${orderId} AND status IN ('PENDING','ACCEPTED') FOR UPDATE`,
      );
      if (active.rows.length) return;
      const { radius, maximum, enabled } = this.policy;
      let reserved = await this.reserve(tx, orderId, restaurantId, radius);
      let pressure = false;
      if (!reserved && enabled) {
        const counts = await zoneCounts(tx, restaurantId, radius);
        pressure = underPressure(this.policy, counts.waiting, counts.free);
        if (pressure)
          reserved = await this.reserve(tx, orderId, restaurantId, maximum);
      }
      if (!reserved) {
        // The order lock serializes retries. Never lock a sibling job held by another worker.
        const other = await tx.execute(
          sql`SELECT 1 FROM dispatch_jobs WHERE order_id=${orderId} AND kind='DISPATCH' LIMIT 1`,
        );
        if (other.rows.length) return;
        const seconds = noMatchDelay(this.policy, pressure, job.attempts);
        await tx.insert(dispatchJobs).values({
          orderId,
          kind: 'DISPATCH',
          attempts: job.attempts + 1,
          runAt: sql`clock_timestamp()+${seconds}::int*interval '1 second'`,
        });
      }
    };
    return warn
      ? recoverableClaim(this.database, handle, warn)
      : runNext(this.database, handle);
  }

  private async reserve(
    tx: Tx,
    orderId: string,
    restaurantId: string,
    radius: number,
  ) {
    // Competing orders can take another free slot without waiting on this one.
    const [slot] = (
      await tx.execute<{
        rider_id: string;
        slot_no: number;
        distance_m: number;
      }>(sql`
 SELECT s.rider_id,s.slot_no,c.distance_m
 FROM (${candidates(restaurantId, radius)}) c
 JOIN rider_slots s ON s.rider_id=c.rider_id
 LEFT JOIN (
 SELECT rider_id,bool_or(status='REJECTED') AS rejected,
 max(expires_at) FILTER (WHERE status='EXPIRED') AS last_expiry
 FROM dispatch_offers WHERE order_id=${orderId} GROUP BY rider_id
 ) history ON history.rider_id=s.rider_id
 WHERE history.rejected IS NOT TRUE
 AND (history.last_expiry IS NULL OR history.last_expiry<=statement_timestamp()-interval '60 seconds')
 AND NOT EXISTS (SELECT 1 FROM dispatch_offers o WHERE o.rider_id=s.rider_id AND o.slot_no=s.slot_no AND o.status IN ('PENDING','ACCEPTED'))
 ORDER BY history.rider_id IS NOT NULL,c.distance_m,s.rider_id,s.slot_no
 LIMIT 1 FOR UPDATE OF s SKIP LOCKED`)
    ).rows;
    if (!slot) return false;
    // A local slot might have opened between the two searches.
    const surge = slot.distance_m > this.policy.radius;
    const offerRadius = surge ? radius : this.policy.radius;
    if (!(await eligible(tx, slot.rider_id, restaurantId, offerRadius)))
      return false;
    // A changed slot between the candidate snapshot and lock acquisition loses to the unique index.
    const saved = await tx.execute(sql`
 WITH offered AS (
 INSERT INTO dispatch_offers(order_id,rider_id,slot_no,radius_meters,surge)
 VALUES (${orderId},${slot.rider_id},${slot.slot_no},${offerRadius},${surge})
 ON CONFLICT DO NOTHING RETURNING id,order_id,expires_at
 )
 INSERT INTO dispatch_jobs(kind,order_id,offer_id,run_at)
 SELECT 'EXPIRE_OFFER',order_id,id,expires_at FROM offered RETURNING id`);
    if (!saved.rows.length) return false;
    await timeline(tx, orderId, 'OFFER_CREATED');
    return true;
  }
}
