CREATE FUNCTION reject_order_event_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order events are append-only' USING ERRCODE = '55000';
END $$;
--> statement-breakpoint
CREATE TRIGGER preserve_order_events BEFORE DELETE OR UPDATE ON order_events
FOR EACH ROW EXECUTE FUNCTION reject_order_event_change();
