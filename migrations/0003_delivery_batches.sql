CREATE TABLE "delivery_batches" (
	"rider_id" uuid PRIMARY KEY NOT NULL,
	"first_order" uuid NOT NULL,
	"second_order" uuid NOT NULL,
	CONSTRAINT "distinct_batch_orders" CHECK ("delivery_batches"."first_order" <> "delivery_batches"."second_order")
);
--> statement-breakpoint
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_rider_id_riders_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."riders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_first_order_orders_id_fk" FOREIGN KEY ("first_order") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_batches" ADD CONSTRAINT "delivery_batches_second_order_orders_id_fk" FOREIGN KEY ("second_order") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;