import { sql } from 'drizzle-orm';
import { nearbyRiders, radiusMeters } from '../location/availability.js';
import { delaySeconds, type Tx } from './queue.js';

function positive(name: string, value: string) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1)
    throw new Error(name + ' must be a positive integer');
  return n;
}

export function surgeSettings(env: NodeJS.ProcessEnv) {
  const flag = env.ENABLE_SURGE ?? 'false';
  if (flag !== 'true' && flag !== 'false')
    throw new Error('ENABLE_SURGE must be true or false');
  const enabled = flag === 'true';
  const radius = radiusMeters(env.DISPATCH_RADIUS_METERS);
  const maximum = positive(
    'SURGE_RADIUS_METERS',
    env.SURGE_RADIUS_METERS ?? '8000',
  );
  if (enabled && maximum <= radius)
    throw new Error('SURGE_RADIUS_METERS must exceed DISPATCH_RADIUS_METERS');
  const minimum = positive('SURGE_MIN_WAITING', env.SURGE_MIN_WAITING ?? '3');
  const retryCap = positive(
    'SURGE_RETRY_CAP_SECONDS',
    env.SURGE_RETRY_CAP_SECONDS ?? '5',
  );
  if (retryCap < 4 || retryCap > 15)
    throw new Error('SURGE_RETRY_CAP_SECONDS must be between 4 and 15');
  return { enabled, radius, maximum, minimum, retryCap };
}

export type SurgePolicy = ReturnType<typeof surgeSettings>;

export function underPressure(
  policy: SurgePolicy,
  waiting: number,
  free: number,
) {
  return policy.enabled && waiting >= policy.minimum && waiting > free;
}

// Read both counts at one database instant. This never reserves capacity.
export async function zoneCounts(tx: Tx, restaurantId: string, radius: number) {
  const [row] = (
    await tx.execute<{ waiting: number; free: number }>(sql`
 SELECT (
   SELECT count(*)::int FROM orders o
   JOIN restaurants r ON r.id=o.restaurant_id
   JOIN restaurants center ON center.id=${restaurantId}
   WHERE o.status='READY' AND o.payment_status='SUCCEEDED'
   AND ST_Distance(r.pickup::geography,center.pickup::geography)<=${radius}
   AND NOT EXISTS (SELECT 1 FROM dispatch_offers a WHERE a.order_id=o.id
     AND a.status IN ('PENDING','ACCEPTED'))
 ) AS waiting, (
   SELECT count(*)::int FROM (${nearbyRiders(restaurantId, radius)}) nearby
   JOIN rider_slots s ON s.rider_id=nearby.rider_id
   WHERE NOT EXISTS (SELECT 1 FROM dispatch_offers a WHERE a.rider_id=s.rider_id
     AND a.slot_no=s.slot_no AND a.status IN ('PENDING','ACCEPTED'))
 ) AS free`)
  ).rows;
  if (!row) throw new Error('Missing dispatch counts');
  return row;
}

// Only a shortage changes no-match delays. Transaction failures use delaySeconds directly.
export function noMatchDelay(
  policy: SurgePolicy,
  pressure: boolean,
  attempts: number,
) {
  const normal = delaySeconds(attempts);
  return policy.enabled && pressure
    ? Math.min(normal, policy.retryCap)
    : normal;
}
