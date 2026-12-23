import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../auth/tokens.js';
import { Database } from '../database/database.js';
import { remaining, settings } from './eta.js';

interface Row extends Record<string, unknown> {
  id: string;
  customer_id: string;
  status: string;
  promised_at: string | null;
  instant: string;
  assigned: boolean;
  last_seen_at: string | null;
  lat: number | null;
  lng: number | null;
  meters: number | null;
  pickup_pending: boolean;
  second_stop: boolean;
}

@Injectable()
export class Snapshots {
  private readonly config = settings(process.env);
  constructor(private readonly database: Database) {}
  async read(
    actor: Actor,
    id: string,
    connection: Pick<Database['db'], 'execute'> = this.database.db,
  ) {
    if (actor.role !== 'CUSTOMER') throw new ForbiddenException();
    const [row] = (
      await connection.execute<Row>(sql`
 SELECT o.id,o.customer_id,o.status,o.promised_at,statement_timestamp() AS instant,
 a.id IS NOT NULL AS assigned,l.last_seen_at,ST_Y(l.position) AS lat,ST_X(l.position) AS lng,
 route.pickup_pending, b.second_order=o.id AS second_stop,
 CASE WHEN l.rider_id IS NULL THEN NULL ELSE
   (CASE WHEN route.pickup_pending THEN
      ST_Distance(l.position::geography,r.pickup::geography)+ST_Distance(r.pickup::geography,route.stop)
    ELSE ST_Distance(l.position::geography,route.stop) END)
    + CASE WHEN b.second_order=o.id THEN ST_Distance(route.stop,o.delivery::geography) ELSE 0 END
 END AS meters
 FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
 LEFT JOIN dispatch_offers a ON a.order_id=o.id AND a.status='ACCEPTED' AND o.status IN ('READY','PICKED_UP')
 LEFT JOIN rider_locations l ON l.rider_id=a.rider_id AND l.last_seen_at>statement_timestamp()-interval '60 seconds'
 LEFT JOIN delivery_batches b ON b.rider_id=a.rider_id AND o.id IN (b.first_order,b.second_order)
 LEFT JOIN orders first_drop ON first_drop.id=b.first_order
 LEFT JOIN orders last_drop ON last_drop.id=b.second_order
 CROSS JOIN LATERAL (SELECT coalesce(first_drop.delivery,o.delivery)::geography AS stop,
    o.status='READY' OR coalesce(first_drop.status='READY' OR last_drop.status='READY',false) AS pickup_pending
 ) route
 WHERE o.id=${id}`)
    ).rows;
    if (!row) throw new NotFoundException();
    if (row.customer_id !== actor.id) throw new ForbiddenException();
    const now = Date.parse(row.instant);
    const promise = row.promised_at ? new Date(row.promised_at) : null;
    const estimate = remaining(
      this.config,
      row.pickup_pending ? 'READY' : row.status,
      row.meters,
      now,
      promise?.getTime() ?? null,
    );
    const seconds =
      estimate !== null && row.second_stop
        ? estimate + this.config.handoff
        : estimate;
    return {
      order_id: row.id,
      status: row.status,
      assigned: row.assigned,
      location: row.last_seen_at
        ? {
            lat: row.lat,
            lng: row.lng,
            last_seen_at: new Date(row.last_seen_at).toISOString(),
          }
        : null,
      promised_at: promise?.toISOString() ?? null,
      eta_seconds: seconds,
      eta_at:
        seconds === null ? null : new Date(now + seconds * 1000).toISOString(),
      observed_at: new Date(now).toISOString(),
    };
  }
}
