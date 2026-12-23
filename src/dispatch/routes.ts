import { ConflictException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { deliveryBatches } from '../database/schema.js';
import { notifyOrder } from '../tracking/signals.js';
import { plan, type BatchSettings } from './batching.js';
import type { Tx } from './queue.js';

// Acceptance and status changes already hold their own order and offer.
// Serialize on the rider, then take a fresh snapshot without locking a sibling.
export async function lockRider(tx: Tx, rider: string) {
  await tx.execute(
    sql`SELECT id FROM riders WHERE id=${rider} FOR NO KEY UPDATE`,
  );
}

export async function activeRoute(
  db: Pick<Database['db'], 'execute'>,
  rider: string,
) {
  const [row] = (
    await db.execute<{
      first_order: string;
      second_order: string;
      first_ready: boolean;
      second_ready: boolean;
    }>(sql`
    SELECT b.first_order,b.second_order,a.status='READY' AS first_ready,c.status='READY' AS second_ready
    FROM delivery_batches b JOIN orders a ON a.id=b.first_order JOIN orders c ON c.id=b.second_order
    WHERE b.rider_id=${rider}`)
  ).rows;
  if (!row) return null;
  const delivery_order_ids = [row.first_order, row.second_order];
  const pickup_order_ids = delivery_order_ids.filter((_, i) =>
    i === 0 ? row.first_ready : row.second_ready,
  );
  return { pickup_order_ids, delivery_order_ids };
}

export async function updateRoute(
  tx: Tx,
  rider: string,
  id: string,
  status: string,
) {
  await lockRider(tx, rider);
  const route = await activeRoute(tx, rider);
  if (!route || !route.delivery_order_ids.includes(id)) return;
  const [first, second] = route.delivery_order_ids;
  if (status === 'DELIVERED' && (route.pickup_order_ids.length || id !== first))
    throw new ConflictException();
  // After either order closes, the remaining assignment has a direct ETA.
  if (status === 'DELIVERED' || status === 'CANCELLED')
    await tx.delete(deliveryBatches).where(eq(deliveryBatches.riderId, rider));
  await tx.execute(notifyOrder(id === first ? second! : first!));
}

export async function pairAccepted(
  tx: Tx,
  rider: string,
  id: string,
  config: BatchSettings,
) {
  const { rows } = await tx.execute<{
    id: string;
    current_m: number;
    other_m: number;
    between_m: number;
  }>(sql`
    SELECT b.id,ST_Distance(r.pickup::geography,a.delivery::geography) AS current_m,
      ST_Distance(r.pickup::geography,b.delivery::geography) AS other_m,
      ST_Distance(a.delivery::geography,b.delivery::geography) AS between_m
    FROM orders a JOIN restaurants r ON r.id=a.restaurant_id
    JOIN dispatch_offers f ON f.rider_id=${rider} AND f.status='ACCEPTED'
    JOIN orders b ON b.id=f.order_id AND b.restaurant_id=a.restaurant_id
    WHERE a.id=${id} AND b.id<>a.id AND b.status='READY' AND b.payment_status='SUCCEEDED'
      AND NOT EXISTS(SELECT FROM delivery_batches WHERE rider_id=${rider})
    ORDER BY f.accepted_at,b.id`);
  for (const row of rows) {
    const route = plan(
      config,
      { id, meters: row.current_m },
      { id: row.id, meters: row.other_m },
      row.between_m,
    );
    if (!route) continue;
    await tx.insert(deliveryBatches).values({
      riderId: rider,
      firstOrder: route.first,
      secondOrder: route.second,
    });
    await tx.execute(notifyOrder(row.id));
    return;
  }
}
