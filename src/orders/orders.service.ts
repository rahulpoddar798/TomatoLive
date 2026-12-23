import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { notifyOrder } from '../tracking/signals.js';
import { updateRoute } from '../dispatch/routes.js';
import { promiseAt, settings } from '../tracking/eta.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { requireTransition, type StatusRequest } from './transitions.js';
import { Database } from '../database/database.js';
import {
  dispatchJobs,
  dispatchOffers,
  idempotencyKeys,
  orderEvents,
  orderItems,
  orders,
  restaurants,
  wgs84,
} from '../database/schema.js';
import type { Actor } from '../auth/tokens.js';
import type { normalize } from './create-order.js';

class ConcurrentCreation extends Error {}

function requireAccess(
  actor: Actor,
  customer: string,
  restaurant: string,
  rider: string | null,
) {
  if (
    actor.role === 'ADMIN' ||
    (actor.role === 'CUSTOMER' && actor.id === customer) ||
    (actor.role === 'RESTAURANT' && actor.id === restaurant) ||
    (actor.role === 'RIDER' && actor.id === rider)
  )
    return;
  throw new ForbiddenException();
}

@Injectable()
export class OrdersService {
  private readonly eta = settings(process.env);
  constructor(private readonly database: Database) {}
  async read(actor: Actor, id: string) {
    const [order] = await this.database.db
      .select({
        id: orders.id,
        total: orders.total,
        status: orders.status,
        customer: orders.customerId,
        restaurant: orders.restaurantId,
        rider: dispatchOffers.riderId,
      })
      .from(orders)
      .leftJoin(
        dispatchOffers,
        and(
          eq(dispatchOffers.orderId, orders.id),
          eq(dispatchOffers.status, 'ACCEPTED'),
        ),
      )
      .where(eq(orders.id, id));
    if (!order) throw new NotFoundException();
    requireAccess(actor, order.customer, order.restaurant, order.rider);
    return { id: order.id, total: order.total, status: order.status };
  }
  async change(actor: Actor, id: string, status: StatusRequest['status']) {
    return this.database.db.transaction(async (tx) => {
      // Match the worker lock order. Stale jobs are rechecked by workers, never locked here.
      const [order] = await tx
        .select({
          customer: orders.customerId,
          restaurant: orders.restaurantId,
          status: orders.status,
          payment: orders.paymentStatus,
        })
        .from(orders)
        .where(eq(orders.id, id))
        // A concurrent pair can take a foreign-key reference to this order
        // while this transaction waits for the rider. Neither changes its ID.
        .for('no key update');
      if (!order) throw new NotFoundException();
      const [offer] = await tx
        .select({
          id: dispatchOffers.id,
          rider: dispatchOffers.riderId,
          status: dispatchOffers.status,
        })
        .from(dispatchOffers)
        .where(
          and(
            eq(dispatchOffers.orderId, id),
            inArray(dispatchOffers.status, ['PENDING', 'ACCEPTED']),
          ),
        )
        .for('update');
      requireAccess(
        actor,
        order.customer,
        order.restaurant,
        offer?.status === 'ACCEPTED' ? offer.rider : null,
      );
      requireTransition(
        actor.role,
        order.status,
        status,
        order.payment === 'SUCCEEDED',
      );
      if (offer?.status === 'ACCEPTED')
        await updateRoute(tx, offer.rider, id.toLowerCase(), status);
      const [updated] = await tx
        .update(orders)
        .set({
          status,
          ...(status === 'ACCEPTED' ? { promisedAt: promiseAt(this.eta) } : {}),
        })
        .where(eq(orders.id, id))
        .returning({
          id: orders.id,
          status: orders.status,
          total: orders.total,
        });
      if (!updated) throw new Error('Missing locked order');
      if (offer && (status === 'CANCELLED' || status === 'DELIVERED')) {
        await tx
          .update(dispatchOffers)
          .set({
            status: status === 'DELIVERED' ? 'COMPLETED' : 'CANCELLED',
            closedAt: sql`clock_timestamp()`,
          })
          .where(eq(dispatchOffers.id, offer.id));
      }
      await tx.insert(orderEvents).values({
        orderId: id,
        actorId: actor.id,
        kind: 'STATUS_CHANGED',
        previousStatus: order.status,
        status,
      });
      if (status === 'READY')
        await tx.insert(dispatchJobs).values({ orderId: id, kind: 'DISPATCH' });
      await tx.execute(notifyOrder(updated.id));
      return updated;
    });
  }

  async create(
    customerId: string,
    { key, body, total }: ReturnType<typeof normalize>,
  ) {
    const db = this.database.db;
    const requestHash = createHash('sha256')
      .update(JSON.stringify(body))
      .digest('hex');
    const replay = async () => {
      const [saved] = await db
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.customerId, customerId),
            eq(idempotencyKeys.key, key),
          ),
        );
      if (saved && saved.requestHash !== requestHash)
        throw new ConflictException();
      return saved?.response;
    };
    const previous = await replay();
    if (previous) return previous;
    try {
      return await db.transaction(async (tx) => {
        const restaurantId = body.restaurant_id;
        const [restaurant] = await tx
          .select({ id: restaurants.id })
          .from(restaurants)
          .where(eq(restaurants.id, restaurantId));
        if (!restaurant) throw new NotFoundException();
        const [order] = await tx
          .insert(orders)
          .values({
            customerId,
            restaurantId,
            delivery: wgs84(body.delivery),
            total,
          })
          .returning({
            id: orders.id,
            status: orders.status,
            total: orders.total,
          });
        if (!order) throw new Error('Missing inserted order');
        await tx.insert(orderItems).values(
          body.items.map((item) => ({
            orderId: order.id,
            name: item.name,
            quantity: item.quantity,
            unitPrice: item.unit_price,
          })),
        );
        await tx.insert(orderEvents).values({
          orderId: order.id,
          actorId: customerId,
          kind: 'ORDER_CREATED',
          status: order.status,
        });
        const [saved] = await tx
          .insert(idempotencyKeys)
          .values({
            customerId,
            key,
            requestHash,
            orderId: order.id,
            response: order,
          })
          .onConflictDoNothing({
            target: [idempotencyKeys.customerId, idempotencyKeys.key],
          })
          .returning({ id: idempotencyKeys.orderId });
        // A concurrent winner must commit before ON CONFLICT returns. Roll back all losing writes before replay.
        if (!saved) throw new ConcurrentCreation();
        return order;
      });
    } catch (error) {
      if (!(error instanceof ConcurrentCreation)) throw error;
      const winner = await replay();
      if (!winner) throw error;
      return winner;
    }
  }
}
