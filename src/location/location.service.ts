import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Coordinates } from '../auth/requests.js';
import { Database } from '../database/database.js';
import { wgs84 } from '../database/schema.js';
import { candidates, radiusMeters } from './availability.js';

@Injectable()
export class LocationService {
  private readonly radius = radiusMeters(process.env.DISPATCH_RADIUS_METERS);
  constructor(private readonly database: Database) {}
  async nearest(restaurantId: string) {
    const result = await this.database.db.execute<{
      rider_id: string;
      distance_m: number;
    }>(candidates(restaurantId, this.radius));
    return result.rows;
  }
  async ping(id: string, position: Coordinates) {
    const result = await this.database.db.execute<{
      rider_id: string;
      last_seen_at: string;
    }>(sql`
 WITH ping AS (INSERT INTO rider_locations (rider_id,position)
 SELECT id, ${wgs84(position)} FROM riders WHERE id=${id}
 ON CONFLICT (rider_id) DO UPDATE
 SET position=excluded.position,last_seen_at=clock_timestamp()
 RETURNING rider_id,last_seen_at)
 SELECT ping.*,CASE WHEN f.order_id IS NOT NULL THEN pg_notify('tomato_tracking',f.order_id::text) END
 FROM ping LEFT JOIN dispatch_offers f ON f.rider_id=ping.rider_id AND f.status='ACCEPTED'`);
    const row = result.rows[0];
    if (!row) throw new NotFoundException();
    return {
      rider_id: row.rider_id,
      last_seen_at: new Date(row.last_seen_at).toISOString(),
    };
  }
}
