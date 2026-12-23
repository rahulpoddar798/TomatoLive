import { sql } from 'drizzle-orm';
import { riderLocations } from '../database/schema.js';

// Evaluate freshness at query time so offline detection needs no cleanup job.
export const online = sql`${riderLocations.lastSeenAt} > statement_timestamp() - interval '60 seconds'`;

export function radiusMeters(value: string | undefined) {
  if (value === undefined) return 5000;
  const radius = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(radius) || radius < 1)
    throw new Error('DISPATCH_RADIUS_METERS must be a positive integer');
  return radius;
}

export function nearbyRiders(restaurantId: string, radius: number) {
  return sql`
 SELECT rider_id, ST_Distance(position::geography, pickup::geography) AS distance_m
 FROM rider_locations
 JOIN restaurants ON restaurants.id=${restaurantId}
 WHERE ${online}
 -- Pad the index filter for geodesic roundoff. The distance check sets the actual boundary.
 AND ST_DWithin(position::geography, pickup::geography, ${radius + 0.001})
 AND ST_Distance(position::geography, pickup::geography) <= ${radius}`;
}

// A candidate snapshot only. Dispatch must recheck eligibility under lock.
export function candidates(restaurantId: string, radius: number) {
  return sql`${nearbyRiders(restaurantId, radius)}
 AND EXISTS (
   SELECT 1 FROM rider_slots s WHERE s.rider_id=rider_locations.rider_id
   AND NOT EXISTS (
     SELECT 1 FROM dispatch_offers o
     WHERE o.rider_id=s.rider_id AND o.slot_no=s.slot_no
     AND o.status IN ('PENDING','ACCEPTED')
   )
 )
 ORDER BY distance_m, rider_id`;
}
