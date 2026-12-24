import { notifyOrder } from '../tracking/signals.js';
import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { dispatchJobs } from '../database/schema.js';
import { eligible, timeline } from './dispatch.js';
import { radiusMeters } from '../location/availability.js';
import { batchSettings } from './batching.js';
import { lockRider, pairAccepted } from './routes.js';

@Injectable()
export class OffersService {
  private readonly radius = radiusMeters(process.env.DISPATCH_RADIUS_METERS);
  private readonly batching = batchSettings(process.env);
  constructor(private readonly database: Database) {}
  async answer(
    riderId: string,
    offerId: string,
    action: 'ACCEPTED' | 'REJECTED',
    allowBatching = false,
  ) {
    const tryPair =
      action === 'ACCEPTED' && allowBatching && this.batching.enabled;
    const result = await this.database.db.transaction(async (tx) => {
      // Discover the immutable parent first. Lock order, offer and reserved slot before checking time.
      const [order] = (
        await tx.execute<{
          id: string;
          restaurant_id: string;
          status: string;
          payment_status: string;
          rider_id: string;
        }>(sql`
 SELECT o.id,o.restaurant_id,o.status,o.payment_status,f.rider_id
 FROM orders o JOIN dispatch_offers f ON f.order_id=o.id
 WHERE f.id=${offerId} FOR UPDATE OF o`)
      ).rows;
      if (!order) throw new NotFoundException();
      if (order.rider_id !== riderId) throw new ForbiddenException();
      if (order.status !== 'READY' || order.payment_status !== 'SUCCEEDED')
        throw new ConflictException();
      const [offer] = (
        await tx.execute<{
          slot_no: number;
          status: string;
          radius: number | null;
        }>(sql`
 SELECT slot_no,status,radius_meters::float8 AS radius FROM dispatch_offers WHERE id=${offerId} AND rider_id=${riderId} FOR UPDATE`)
      ).rows;
      if (!offer || offer.status !== 'PENDING') throw new ConflictException();
      await tx.execute(
        sql`SELECT slot_no FROM rider_slots WHERE rider_id=${riderId} AND slot_no=${offer.slot_no} FOR UPDATE`,
      );
      if (tryPair) await lockRider(tx, riderId);
      const valid =
        action !== 'ACCEPTED' ||
        (await eligible(
          tx,
          riderId,
          order.restaurant_id,
          offer.radius ?? this.radius,
        ));
      const decision = valid ? action : 'CANCELLED';
      // Use one database instant for the deadline and the stored timestamp.
      const [updated] = (
        await tx.execute<{
          offer_id: string;
          order_id: string;
          status: string;
        }>(sql`
 WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS t)
 UPDATE dispatch_offers f SET
 status=CASE WHEN instant.t>=expires_at THEN 'EXPIRED'::offer_status ELSE ${decision}::offer_status END,
 accepted_at=CASE WHEN instant.t<expires_at AND ${decision}::text='ACCEPTED' THEN instant.t END,
 closed_at=CASE WHEN instant.t>=expires_at OR ${decision}::text<>'ACCEPTED' THEN instant.t END
 FROM instant WHERE f.id=${offerId}
 RETURNING f.id AS offer_id,f.order_id,f.status`)
      ).rows;
      if (!updated) throw new Error('Missing locked offer');
      await timeline(
        tx,
        order.id,
        'OFFER_' + updated.status,
        updated.status === action ? riderId : undefined,
      );
      if (updated.status === 'ACCEPTED' && tryPair)
        await pairAccepted(tx, riderId, order.id, this.batching);
      if (updated.status === 'ACCEPTED')
        await tx.execute(notifyOrder(order.id));
      if (updated.status !== 'ACCEPTED')
        await tx
          .insert(dispatchJobs)
          .values({ orderId: order.id, kind: 'DISPATCH' });
      return updated;
    });
    // A late or ineligible answer must commit its release and retry before HTTP 409.
    if (result.status !== action) throw new ConflictException();
    return result;
  }
  async list(riderId: string) {
    const result = await this.database.db.execute(sql`
 SELECT f.id AS offer_id, f.order_id FROM dispatch_offers f
 JOIN orders o ON o.id=f.order_id
 WHERE f.rider_id=${riderId} AND f.status='PENDING'
 AND f.expires_at>statement_timestamp() AND o.status='READY'
 ORDER BY f.expires_at,f.id`);
    return { offers: result.rows };
  }
}
