ALTER TABLE "dispatch_offers" ADD COLUMN "radius_meters" bigint;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "surge" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "recent_surge_offers" ON "dispatch_offers" USING btree ("offered_at") WHERE "dispatch_offers"."surge";--> statement-breakpoint
CREATE INDEX "ready_by_pickup" ON "orders" USING btree ("restaurant_id","id") WHERE "orders"."status" = 'READY' AND "orders"."payment_status" = 'SUCCEEDED';--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "valid_offer_radius" CHECK (("dispatch_offers"."radius_meters" IS NULL AND NOT "dispatch_offers"."surge") OR
        ("dispatch_offers"."radius_meters" IS NOT NULL AND "dispatch_offers"."radius_meters" BETWEEN 1 AND 9007199254740991));