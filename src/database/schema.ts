import { sql, type SQLWrapper } from 'drizzle-orm';
import {
  bigint,
  boolean,
  pgEnum,
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  geometry,
  check,
  unique,
  foreignKey,
  index,
  primaryKey,
  jsonb,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const actorRole = pgEnum('actor_role', [
  'CUSTOMER',
  'RESTAURANT',
  'RIDER',
  'ADMIN',
]);
export const orderStatus = pgEnum('order_status', [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
]);
export const paymentStatus = pgEnum('payment_status', [
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'REFUNDED',
]);
export const offerStatus = pgEnum('offer_status', [
  'PENDING',
  'ACCEPTED',
  'EXPIRED',
  'REJECTED',
  'COMPLETED',
  'CANCELLED',
]);
export const jobKind = pgEnum('job_kind', ['DISPATCH', 'EXPIRE_OFFER']);
export const delayReason = pgEnum('delay_reason', [
  'PAYMENT_PENDING',
  'RESTAURANT_PREPARATION_DELAY',
  'RIDER_UNAVAILABLE',
  'OFFER_TIMEOUT',
  'PICKUP_DELAY',
  'RIDER_OFFLINE',
  'DELIVERY_DELAY',
  'NO_DELAY',
  'UNKNOWN',
]);

const id = () => uuid('id').primaryKey().defaultRandom();
const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time('created_at').notNull().defaultNow();
const point = (name: string) =>
  geometry(name, { type: 'point', mode: 'xy', srid: 4326 }).notNull();
// The built-in point serializer omits the SRID. Use this expression for writes.
export function wgs84({ lng, lat }: { lng: number; lat: number }) {
  return sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}),4326)`;
}
const validPoint = (p: SQLWrapper) => sql`
  ST_SRID(${p}) = 4326 AND NOT ST_IsEmpty(${p}) AND ST_X(${p}) BETWEEN -180 AND 180 AND ST_Y(${p}) BETWEEN -90 AND 90`;

export const users = pgTable(
  'users',
  {
    id: id(),
    role: actorRole('role').notNull(),
    email: text('email').unique(),
    passwordHash: text('password_hash'),
    createdAt: created(),
  },
  (t) => [unique('users_id_role').on(t.id, t.role)],
);

// The profile ID doubles as the authenticated actor ID.
export const restaurants = pgTable(
  'restaurants',
  {
    id: uuid('id').primaryKey(),
    role: actorRole('role').notNull().default('RESTAURANT'),
    name: text('name').notNull(),
    pickup: point('pickup'),
  },
  (t) => [
    check('restaurant_role', sql`${t.role} = 'RESTAURANT'`),
    foreignKey({
      name: 'restaurant_actor',
      columns: [t.id, t.role],
      foreignColumns: [users.id, users.role],
    }),
    check('valid_pickup', validPoint(t.pickup)),
  ],
);

export const riders = pgTable(
  'riders',
  {
    id: uuid('id').primaryKey(),
    role: actorRole('role').notNull().default('RIDER'),
  },
  (t) => [
    check('rider_role', sql`${t.role} = 'RIDER'`),
    foreignKey({
      name: 'rider_actor',
      columns: [t.id, t.role],
      foreignColumns: [users.id, users.role],
    }),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: id(),
    customerId: uuid('customer_id').notNull(),
    customerRole: actorRole('customer_role').notNull().default('CUSTOMER'),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    delivery: point('delivery'),
    total: integer('total').notNull(),
    status: orderStatus('status').notNull().default('PLACED'),
    paymentStatus: paymentStatus('payment_status').notNull().default('PENDING'),
    createdAt: created(),
    promisedAt: time('promised_at'),
  },
  (t) => [
    check('customer_role', sql`${t.customerRole} = 'CUSTOMER'`),
    foreignKey({
      name: 'order_customer',
      columns: [t.customerId, t.customerRole],
      foreignColumns: [users.id, users.role],
    }),
    check('valid_delivery', validPoint(t.delivery)),
    check('nonnegative_total', sql`${t.total} >= 0`),
    check(
      'paid_before_acceptance',
      sql`${t.status} IN ('PLACED','CANCELLED') OR ${t.paymentStatus} = 'SUCCEEDED'`,
    ),
    unique('order_amount').on(t.id, t.total),
    unique('order_owner').on(t.customerId, t.id),
    index('restaurant_orders').on(t.restaurantId, t.createdAt),
    index('ready_by_pickup')
      .on(t.restaurantId, t.id)
      .where(sql`${t.status} = 'READY' AND ${t.paymentStatus} = 'SUCCEEDED'`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: id(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: integer('unit_price').notNull(),
  },
  (t) => [
    check('positive_quantity', sql`${t.quantity} > 0`),
    check('nonnegative_price', sql`${t.unitPrice} >= 0`),
    index('items_by_order').on(t.orderId),
  ],
);

// Capacity is the number of provisioned slots, never a mutable counter.
export const riderSlots = pgTable(
  'rider_slots',
  {
    riderId: uuid('rider_id')
      .notNull()
      .references(() => riders.id),
    slotNo: integer('slot_no').notNull(),
  },
  (t) => [
    primaryKey({ name: 'rider_slot_pk', columns: [t.riderId, t.slotNo] }),
    check('positive_slot', sql`${t.slotNo} > 0`),
  ],
);

export const riderLocations = pgTable(
  'rider_locations',
  {
    riderId: uuid('rider_id')
      .primaryKey()
      .references(() => riders.id),
    position: point('position'),
    lastSeenAt: time('last_seen_at')
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    index('rider_position_gist').using('gist', sql`(${t.position}::geography)`),
    index('rider_heartbeat').on(t.lastSeenAt),
    check('valid_position', validPoint(t.position)),
  ],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    actorId: uuid('actor_id').references(() => users.id),
    kind: text('kind').notNull(),
    previousStatus: orderStatus('previous_status'),
    status: orderStatus('status').notNull(),
    createdAt: time('created_at')
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [index('order_timeline').on(t.orderId, t.createdAt, t.id)],
);

export const paymentEvents = pgTable(
  'payment_events',
  {
    providerEventId: text('provider_event_id').primaryKey(),
    orderId: uuid('order_id').notNull(),
    amount: integer('amount').notNull(),
    type: text('type').notNull(),
    processedAt: time('processed_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('one_successful_payment')
      .on(t.orderId)
      .where(sql`${t.type} = 'payment.succeeded'`),
    check(
      'payment_event_id_present',
      sql`length(trim(${t.providerEventId})) > 0`,
    ),
    foreignKey({
      name: 'payment_order_amount',
      columns: [t.orderId, t.amount],
      foreignColumns: [orders.id, orders.total],
    }),
  ],
);

export const delayClassifications = pgTable(
  'delay_classifications',
  {
    id: id(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    reason: delayReason('reason').notNull(),
    evidence: jsonb('evidence').notNull(),
    classifiedAt: time('classified_at').notNull().defaultNow(),
  },
  (t) => [index('order_delays').on(t.orderId, t.classifiedAt)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    customerId: uuid('customer_id').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    orderId: uuid('order_id').notNull(),
    response: jsonb('response').notNull(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ name: 'customer_key', columns: [t.customerId, t.key] }),
    foreignKey({
      name: 'idempotency_owner',
      columns: [t.customerId, t.orderId],
      foreignColumns: [orders.customerId, orders.id],
    }),
    check(
      'key_present',
      sql`length(trim(${t.key})) > 0 AND length(${t.requestHash}) > 0`,
    ),
  ],
);

export const dispatchOffers = pgTable(
  'dispatch_offers',
  {
    id: id(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    riderId: uuid('rider_id').notNull(),
    slotNo: integer('slot_no').notNull(),
    status: offerStatus('status').notNull().default('PENDING'),
    radiusMeters: bigint('radius_meters', { mode: 'number' }),
    surge: boolean('surge').notNull().default(false),
    offeredAt: time('offered_at')
      .notNull()
      .default(sql`statement_timestamp()`),
    expiresAt: time('expires_at')
      .notNull()
      .default(sql`statement_timestamp() + interval '30 seconds'`),
    acceptedAt: time('accepted_at'),
    closedAt: time('closed_at'),
  },
  (t) => [
    foreignKey({
      name: 'offer_slot',
      columns: [t.riderId, t.slotNo],
      foreignColumns: [riderSlots.riderId, riderSlots.slotNo],
    }),
    unique('offer_order').on(t.orderId, t.id),
    check(
      'valid_offer_radius',
      sql`(${t.radiusMeters} IS NULL AND NOT ${t.surge}) OR
        (${t.radiusMeters} IS NOT NULL AND ${t.radiusMeters} BETWEEN 1 AND 9007199254740991)`,
    ),
    index('recent_surge_offers')
      .on(t.offeredAt)
      .where(sql`${t.surge}`),
    check(
      'valid_window',
      sql`${t.expiresAt} > ${t.offeredAt} AND
    (${t.acceptedAt} IS NULL OR (${t.acceptedAt} >= ${t.offeredAt} AND ${t.acceptedAt} < ${t.expiresAt}))`,
    ),
    check(
      'offer_lifecycle',
      sql`
    (${t.closedAt} IS NULL) = (${t.status} IN ('PENDING','ACCEPTED')) AND
    (${t.status} = 'CANCELLED' OR (${t.acceptedAt} IS NOT NULL) = (${t.status} IN ('ACCEPTED','COMPLETED'))) AND
    (${t.closedAt} IS NULL OR ${t.closedAt} >= coalesce(${t.acceptedAt},${t.offeredAt})) AND
    (${t.status} <> 'EXPIRED' OR ${t.closedAt} >= ${t.expiresAt})`,
    ),
    uniqueIndex('one_active_order')
      .on(t.orderId)
      .where(sql`${t.status} IN ('PENDING','ACCEPTED')`),
    uniqueIndex('one_active_slot')
      .on(t.riderId, t.slotNo)
      .where(sql`${t.status} IN ('PENDING','ACCEPTED')`),
    index('rider_offers').on(t.riderId, t.status, t.expiresAt),
  ],
);

export const deliveryBatches = pgTable(
  'delivery_batches',
  {
    riderId: uuid('rider_id')
      .primaryKey()
      .references(() => riders.id),
    firstOrder: uuid('first_order')
      .notNull()
      .references(() => orders.id),
    secondOrder: uuid('second_order')
      .notNull()
      .references(() => orders.id),
  },
  (t) => [
    check('distinct_batch_orders', sql`${t.firstOrder} <> ${t.secondOrder}`),
  ],
);

export const dispatchJobs = pgTable(
  'dispatch_jobs',
  {
    id: id(),
    kind: jobKind('kind').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    offerId: uuid('offer_id'),
    runAt: time('run_at').notNull().defaultNow(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: created(),
  },
  (t) => [
    check('nonnegative_attempts', sql`${t.attempts} >= 0`),
    check(
      'expiry_requires_offer',
      sql`(${t.kind} = 'EXPIRE_OFFER') = (${t.offerId} IS NOT NULL)`,
    ),
    foreignKey({
      name: 'job_offer_order',
      columns: [t.orderId, t.offerId],
      foreignColumns: [dispatchOffers.orderId, dispatchOffers.id],
    }),
    index('due_jobs').on(t.runAt, t.id),
  ],
);
