import { sql } from 'drizzle-orm';

export function settings(env: NodeJS.ProcessEnv) {
  function value(key: string, fallback: number, min = 0) {
    const raw = env[key] ?? String(fallback);
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min || n > 1440)
      throw new Error(key + ' must be an integer from ' + min + ' to 1440');
    return n;
  }
  return {
    prep: value('ETA_PREP_MINUTES', 15) * 60,
    pickup: value('ETA_PICKUP_MINUTES', 2) * 60,
    handoff: value('ETA_HANDOFF_MINUTES', 1) * 60,
    secondsPerMeter: 3.6 / value('ETA_SPEED_KMH', 20, 1),
  };
}
type Config = ReturnType<typeof settings>;

// Evaluated in the locked order update, using the database clock.
export function promiseAt(c: Config) {
  return sql`coalesce(promised_at,statement_timestamp() + (
 ${c.prep + c.pickup + c.handoff}::int + ceil(${c.secondsPerMeter}::float8 *
 (SELECT ST_Distance(r.pickup::geography, orders.delivery::geography) FROM restaurants r WHERE r.id=orders.restaurant_id))
 ) * interval '1 second')`;
}

export function remaining(
  c: Config,
  status: string,
  meters: number | null,
  now: number,
  promise: number | null,
) {
  if (status === 'ACCEPTED')
    return promise === null
      ? null
      : Math.max(0, Math.ceil((promise - now) / 1000));
  if (meters === null || !['READY', 'PICKED_UP'].includes(status)) return null;
  return (
    Math.ceil(meters * c.secondsPerMeter) +
    c.handoff +
    (status === 'READY' ? c.pickup : 0)
  );
}
