import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { orderEvents, orders, paymentEvents } from '../database/schema.js';
import type { PaymentEvent } from './payment-event.js';

@Injectable()
export class PaymentsService {
  constructor(private readonly database: Database) {}

  async record(event: PaymentEvent) {
    const { order_id: orderId, amount } = event.data;
    return this.database.db.transaction(async (tx) => {
      // Serialize with restaurant acceptance, cancellation and other payments.
      const [order] = await tx
        .select({
          status: orders.status,
          payment: orders.paymentStatus,
          total: orders.total,
        })
        .from(orders)
        .where(eq(orders.id, orderId))
        .for('update');
      if (!order) throw new NotFoundException();
      if (
        order.total !== amount ||
        order.status !== 'PLACED' ||
        order.payment !== 'PENDING'
      )
        throw new ConflictException();

      // Both the global provider ID and the per-order success index prevent replay.
      const [saved] = await tx
        .insert(paymentEvents)
        .values({
          providerEventId: event.id,
          type: event.type,
          orderId,
          amount,
        })
        .onConflictDoNothing()
        .returning({ id: paymentEvents.providerEventId });
      if (!saved) throw new ConflictException();

      await tx
        .update(orders)
        .set({ paymentStatus: 'SUCCEEDED' })
        .where(eq(orders.id, orderId));
      await tx.insert(orderEvents).values({
        orderId,
        kind: 'PAYMENT_SUCCEEDED',
        previousStatus: order.status,
        status: order.status,
      });
      return { received: true };
    });
  }
}
