CREATE TYPE "public"."actor_role" AS ENUM('CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN');--> statement-breakpoint
CREATE TYPE "public"."delay_reason" AS ENUM('PAYMENT_PENDING', 'RESTAURANT_PREPARATION_DELAY', 'RIDER_UNAVAILABLE', 'OFFER_TIMEOUT', 'PICKUP_DELAY', 'RIDER_OFFLINE', 'DELIVERY_DELAY', 'NO_DELAY', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."job_kind" AS ENUM('DISPATCH', 'EXPIRE_OFFER');--> statement-breakpoint
CREATE TYPE "public"."offer_status" AS ENUM('PENDING', 'ACCEPTED', 'EXPIRED', 'REJECTED', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED');--> statement-breakpoint
CREATE TABLE "delay_classifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"reason" "delay_reason" NOT NULL,
	"evidence" jsonb NOT NULL,
	"classified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dispatch_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "job_kind" NOT NULL,
	"order_id" uuid NOT NULL,
	"offer_id" uuid,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nonnegative_attempts" CHECK ("dispatch_jobs"."attempts" >= 0),
	CONSTRAINT "expiry_requires_offer" CHECK (("dispatch_jobs"."kind" = 'EXPIRE_OFFER') = ("dispatch_jobs"."offer_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "dispatch_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"rider_id" uuid NOT NULL,
	"slot_no" integer NOT NULL,
	"status" "offer_status" DEFAULT 'PENDING' NOT NULL,
	"offered_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT statement_timestamp() + interval '30 seconds' NOT NULL,
	"accepted_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "offer_order" UNIQUE("order_id","id"),
	CONSTRAINT "valid_window" CHECK ("dispatch_offers"."expires_at" > "dispatch_offers"."offered_at" AND
    ("dispatch_offers"."accepted_at" IS NULL OR ("dispatch_offers"."accepted_at" >= "dispatch_offers"."offered_at" AND "dispatch_offers"."accepted_at" < "dispatch_offers"."expires_at"))),
	CONSTRAINT "offer_lifecycle" CHECK (
    ("dispatch_offers"."closed_at" IS NULL) = ("dispatch_offers"."status" IN ('PENDING','ACCEPTED')) AND
    ("dispatch_offers"."status" = 'CANCELLED' OR ("dispatch_offers"."accepted_at" IS NOT NULL) = ("dispatch_offers"."status" IN ('ACCEPTED','COMPLETED'))) AND
    ("dispatch_offers"."closed_at" IS NULL OR "dispatch_offers"."closed_at" >= coalesce("dispatch_offers"."accepted_at","dispatch_offers"."offered_at")) AND
    ("dispatch_offers"."status" <> 'EXPIRED' OR "dispatch_offers"."closed_at" >= "dispatch_offers"."expires_at"))
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"customer_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"order_id" uuid NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_key" PRIMARY KEY("customer_id","key"),
	CONSTRAINT "key_present" CHECK (length(trim("idempotency_keys"."key")) > 0 AND length("idempotency_keys"."request_hash") > 0)
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "order_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" uuid NOT NULL,
	"actor_id" uuid,
	"kind" text NOT NULL,
	"previous_status" "order_status",
	"status" "order_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"name" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" integer NOT NULL,
	CONSTRAINT "positive_quantity" CHECK ("order_items"."quantity" > 0),
	CONSTRAINT "nonnegative_price" CHECK ("order_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"customer_role" "actor_role" DEFAULT 'CUSTOMER' NOT NULL,
	"restaurant_id" uuid NOT NULL,
	"delivery" geometry(point) NOT NULL,
	"total" integer NOT NULL,
	"status" "order_status" DEFAULT 'PLACED' NOT NULL,
	"payment_status" "payment_status" DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"promised_at" timestamp with time zone,
	CONSTRAINT "order_amount" UNIQUE("id","total"),
	CONSTRAINT "order_owner" UNIQUE("customer_id","id"),
	CONSTRAINT "customer_role" CHECK ("orders"."customer_role" = 'CUSTOMER'),
	CONSTRAINT "valid_delivery" CHECK (
  ST_SRID("orders"."delivery") = 4326 AND NOT ST_IsEmpty("orders"."delivery") AND ST_X("orders"."delivery") BETWEEN -180 AND 180 AND ST_Y("orders"."delivery") BETWEEN -90 AND 90),
	CONSTRAINT "nonnegative_total" CHECK ("orders"."total" >= 0),
	CONSTRAINT "paid_before_acceptance" CHECK ("orders"."status" IN ('PLACED','CANCELLED') OR "orders"."payment_status" = 'SUCCEEDED')
);
--> statement-breakpoint
CREATE TABLE "payment_events" (
	"provider_event_id" text PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"type" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_event_id_present" CHECK (length(trim("payment_events"."provider_event_id")) > 0)
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"role" "actor_role" DEFAULT 'RESTAURANT' NOT NULL,
	"name" text NOT NULL,
	"pickup" geometry(point) NOT NULL,
	CONSTRAINT "restaurant_role" CHECK ("restaurants"."role" = 'RESTAURANT'),
	CONSTRAINT "valid_pickup" CHECK (
  ST_SRID("restaurants"."pickup") = 4326 AND NOT ST_IsEmpty("restaurants"."pickup") AND ST_X("restaurants"."pickup") BETWEEN -180 AND 180 AND ST_Y("restaurants"."pickup") BETWEEN -90 AND 90)
);
--> statement-breakpoint
CREATE TABLE "rider_locations" (
	"rider_id" uuid PRIMARY KEY NOT NULL,
	"position" geometry(point) NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "valid_position" CHECK (
  ST_SRID("rider_locations"."position") = 4326 AND NOT ST_IsEmpty("rider_locations"."position") AND ST_X("rider_locations"."position") BETWEEN -180 AND 180 AND ST_Y("rider_locations"."position") BETWEEN -90 AND 90)
);
--> statement-breakpoint
CREATE TABLE "rider_slots" (
	"rider_id" uuid NOT NULL,
	"slot_no" integer NOT NULL,
	CONSTRAINT "rider_slot_pk" PRIMARY KEY("rider_id","slot_no"),
	CONSTRAINT "positive_slot" CHECK ("rider_slots"."slot_no" > 0)
);
--> statement-breakpoint
CREATE TABLE "riders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"role" "actor_role" DEFAULT 'RIDER' NOT NULL,
	CONSTRAINT "rider_role" CHECK ("riders"."role" = 'RIDER')
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" "actor_role" NOT NULL,
	"email" text,
	"password_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_id_role" UNIQUE("id","role")
);
--> statement-breakpoint
ALTER TABLE "delay_classifications" ADD CONSTRAINT "delay_classifications_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_jobs" ADD CONSTRAINT "dispatch_jobs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_jobs" ADD CONSTRAINT "job_offer_order" FOREIGN KEY ("order_id","offer_id") REFERENCES "public"."dispatch_offers"("order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "offer_slot" FOREIGN KEY ("rider_id","slot_no") REFERENCES "public"."rider_slots"("rider_id","slot_no") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_owner" FOREIGN KEY ("customer_id","order_id") REFERENCES "public"."orders"("customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "order_customer" FOREIGN KEY ("customer_id","customer_role") REFERENCES "public"."users"("id","role") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_order_amount" FOREIGN KEY ("order_id","amount") REFERENCES "public"."orders"("id","total") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurant_actor" FOREIGN KEY ("id","role") REFERENCES "public"."users"("id","role") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_locations" ADD CONSTRAINT "rider_locations_rider_id_riders_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."riders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_slots" ADD CONSTRAINT "rider_slots_rider_id_riders_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."riders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "riders" ADD CONSTRAINT "rider_actor" FOREIGN KEY ("id","role") REFERENCES "public"."users"("id","role") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_delays" ON "delay_classifications" USING btree ("order_id","classified_at");--> statement-breakpoint
CREATE INDEX "due_jobs" ON "dispatch_jobs" USING btree ("run_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_order" ON "dispatch_offers" USING btree ("order_id") WHERE "dispatch_offers"."status" IN ('PENDING','ACCEPTED');--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_slot" ON "dispatch_offers" USING btree ("rider_id","slot_no") WHERE "dispatch_offers"."status" IN ('PENDING','ACCEPTED');--> statement-breakpoint
CREATE INDEX "rider_offers" ON "dispatch_offers" USING btree ("rider_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "order_timeline" ON "order_events" USING btree ("order_id","created_at","id");--> statement-breakpoint
CREATE INDEX "items_by_order" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "restaurant_orders" ON "orders" USING btree ("restaurant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "one_successful_payment" ON "payment_events" USING btree ("order_id") WHERE "payment_events"."type" = 'payment.succeeded';--> statement-breakpoint
CREATE INDEX "rider_position_gist" ON "rider_locations" USING gist (("position"::geography));--> statement-breakpoint
CREATE INDEX "rider_heartbeat" ON "rider_locations" USING btree ("last_seen_at");