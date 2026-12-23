-- Run inside a transaction on a dedicated test database. The caller rolls back.
CREATE FUNCTION pg_temp.must_fail(statement text, expected_state text, expected_name text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual_name text;
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS actual_name = CONSTRAINT_NAME;
    IF SQLSTATE = expected_state AND (expected_name IS NULL OR actual_name = expected_name) THEN
      RETURN;
    END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected % from %', expected_state, statement;
END $$;

SELECT 'RIDER'::actor_role, 'READY'::order_status, 'SUCCEEDED'::payment_status,
       'EXPIRED'::offer_status, 'DISPATCH'::job_kind, 'UNKNOWN'::delay_reason;
SELECT pg_temp.must_fail($q$SELECT 'INVALID'::order_status$q$, '22P02');

INSERT INTO users(id,role) VALUES ('00000000-0000-4000-8000-000000000001','CUSTOMER'), ('00000000-0000-4000-8000-000000000002','RESTAURANT'), ('00000000-0000-4000-8000-000000000003','RIDER'), ('00000000-0000-4000-8000-000000000004','RIDER'), ('00000000-0000-4000-8000-000000000005','CUSTOMER');
INSERT INTO restaurants(id,name,pickup) VALUES ('00000000-0000-4000-8000-000000000002','Kitchen',ST_SetSRID(ST_Point(77,12),4326));
INSERT INTO riders(id) VALUES ('00000000-0000-4000-8000-000000000003'),('00000000-0000-4000-8000-000000000004');
INSERT INTO orders(id,customer_id,restaurant_id,delivery,total)
SELECT v.id::uuid, v.customer::uuid, '00000000-0000-4000-8000-000000000002', ST_SetSRID(ST_Point(77,12),4326), 500
FROM (VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000005'),('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001')) AS v(id,customer);
INSERT INTO order_items(order_id,name,quantity,unit_price) VALUES ('00000000-0000-4000-8000-000000000010','Rice',2,250);
SELECT pg_temp.must_fail($q$UPDATE order_items SET quantity=0$q$, '23514','positive_quantity');
SELECT pg_temp.must_fail($q$UPDATE orders SET total=-1$q$, '23514','nonnegative_total');
SELECT pg_temp.must_fail($q$UPDATE orders SET status='ACCEPTED'$q$, '23514','paid_before_acceptance');
SELECT pg_temp.must_fail($q$UPDATE orders SET delivery=ST_SetSRID(ST_Point(77,95),4326)$q$, '23514','valid_delivery');
SELECT pg_temp.must_fail($q$UPDATE orders SET delivery=ST_SetSRID(ST_Point(77,12),3857)$q$, '23514','valid_delivery');

INSERT INTO rider_slots VALUES ('00000000-0000-4000-8000-000000000003',1),('00000000-0000-4000-8000-000000000003',2),('00000000-0000-4000-8000-000000000004',1);
SELECT pg_temp.must_fail($q$INSERT INTO rider_slots VALUES ('00000000-0000-4000-8000-000000000003',1)$q$,'23505','rider_slot_pk');
SELECT pg_temp.must_fail($q$INSERT INTO rider_slots VALUES ('00000000-0000-4000-8000-000000000003',0)$q$,'23514','positive_slot');

INSERT INTO rider_locations (rider_id,position)
VALUES ('00000000-0000-4000-8000-000000000003',ST_SetSRID(ST_Point(77,12),4326));
INSERT INTO rider_locations (rider_id,position)
VALUES ('00000000-0000-4000-8000-000000000003',ST_SetSRID(ST_Point(77.001,12),4326))
ON CONFLICT (rider_id) DO UPDATE SET position=EXCLUDED.position,last_seen_at=EXCLUDED.last_seen_at;
DO $$ BEGIN
 IF (SELECT count(*) FROM rider_locations) <> 1 OR NOT EXISTS (
   SELECT FROM rider_locations WHERE ST_X(position) = 77.001 AND last_seen_at >= transaction_timestamp()
 ) THEN RAISE EXCEPTION 'Latest location missing'; END IF;
END $$;
SELECT pg_temp.must_fail($q$UPDATE rider_locations SET position=ST_SetSRID(ST_Point(181,0),4326)$q$,'23514','valid_position');

INSERT INTO order_events(order_id,actor_id,kind,status) VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001','created','PLACED'),('00000000-0000-4000-8000-000000000010',NULL,'paid','PLACED');
SELECT pg_temp.must_fail('DELETE FROM order_events','55000');
SELECT pg_temp.must_fail($q$UPDATE order_events SET kind='changed'$q$, '55000');
INSERT INTO payment_events(provider_event_id,order_id,amount,type) VALUES ('evt-1','00000000-0000-4000-8000-000000000010',500,'payment.succeeded');
SELECT pg_temp.must_fail($q$INSERT INTO payment_events SELECT * FROM payment_events$q$, '23505');
SELECT pg_temp.must_fail($q$UPDATE payment_events SET amount=501$q$, '23503','payment_order_amount');
INSERT INTO delay_classifications(order_id,reason,evidence) VALUES ('00000000-0000-4000-8000-000000000010','NO_DELAY','{}');
DO $$ BEGIN
 IF (SELECT array_agg(kind ORDER BY created_at,id) FROM order_events WHERE order_id='00000000-0000-4000-8000-000000000010') IS DISTINCT FROM ARRAY['created','paid'] THEN
    RAISE EXCEPTION 'Unexpected timeline'; END IF;
END $$;

INSERT INTO idempotency_keys(customer_id,key,request_hash,order_id,response)
VALUES ('00000000-0000-4000-8000-000000000001','same','hash1','00000000-0000-4000-8000-000000000010','{"total":500}'),('00000000-0000-4000-8000-000000000005','same','hash2','00000000-0000-4000-8000-000000000011','{"total":500}');
SELECT pg_temp.must_fail('INSERT INTO idempotency_keys SELECT * FROM idempotency_keys','23505','customer_key');
SELECT pg_temp.must_fail($q$UPDATE idempotency_keys SET order_id='00000000-0000-4000-8000-000000000011' WHERE customer_id='00000000-0000-4000-8000-000000000001'$q$, '23503','idempotency_owner');

INSERT INTO dispatch_offers(id,order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000003',1);
INSERT INTO dispatch_jobs(kind,order_id,offer_id,run_at)
SELECT 'EXPIRE_OFFER',order_id,id,expires_at FROM dispatch_offers;
INSERT INTO dispatch_jobs(kind,order_id) VALUES ('DISPATCH','00000000-0000-4000-8000-000000000011');
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM dispatch_jobs WHERE kind='DISPATCH' AND run_at<=clock_timestamp() FOR UPDATE SKIP LOCKED)
 OR NOT EXISTS (SELECT FROM dispatch_offers WHERE expires_at-offered_at=interval '30 seconds')
 THEN RAISE EXCEPTION 'Bad dispatch defaults'; END IF;
END $$;
SELECT pg_temp.must_fail($q$UPDATE dispatch_offers SET status='ACCEPTED',accepted_at=expires_at$q$,'23514','valid_window');
SELECT pg_temp.must_fail($q$INSERT INTO dispatch_jobs(kind,order_id) VALUES ('EXPIRE_OFFER','00000000-0000-4000-8000-000000000010')$q$,'23514','expiry_requires_offer');
SELECT pg_temp.must_fail($q$UPDATE dispatch_jobs SET order_id='00000000-0000-4000-8000-000000000011' WHERE kind='EXPIRE_OFFER'$q$,'23503','job_offer_order');

SELECT pg_temp.must_fail($q$UPDATE dispatch_offers SET slot_no=3$q$,'23503','offer_slot');
SELECT pg_temp.must_fail($q$INSERT INTO riders(id) VALUES ('00000000-0000-4000-8000-000000000001')$q$,'23503','rider_actor');
SELECT pg_temp.must_fail($q$UPDATE orders SET restaurant_id='00000000-0000-4000-8000-000000000099'$q$,'23503');
SELECT pg_temp.must_fail($q$DELETE FROM rider_slots WHERE rider_id='00000000-0000-4000-8000-000000000003' AND slot_no=1$q$,'23503','offer_slot');
SELECT pg_temp.must_fail($q$INSERT INTO rider_locations(rider_id,position) VALUES ('00000000-0000-4000-8000-000000000099',ST_SetSRID(ST_Point(0,0),4326))$q$,'23503');
DO $$ BEGIN
 IF (SELECT count(*) FROM pg_constraint WHERE contype='f' AND convalidated AND connamespace='public'::regnamespace
   AND conrelid IN ('orders'::regclass,'order_items'::regclass,'riders'::regclass,'restaurants'::regclass,
   'rider_slots'::regclass,'rider_locations'::regclass,'order_events'::regclass,'payment_events'::regclass,
   'delay_classifications'::regclass,'idempotency_keys'::regclass,'dispatch_offers'::regclass,'dispatch_jobs'::regclass,
   'delivery_batches'::regclass)) <> 19
 THEN RAISE EXCEPTION 'Unexpected number of validated foreign keys'; END IF;
END $$;

SELECT pg_temp.must_fail($q$INSERT INTO payment_events(provider_event_id,order_id,amount,type) VALUES ('evt-2','00000000-0000-4000-8000-000000000010',500,'payment.succeeded')$q$,'23505','one_successful_payment');
SELECT pg_temp.must_fail($q$INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000004',1)$q$,'23505','one_active_order');
SELECT pg_temp.must_fail($q$INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000003',1)$q$,'23505','one_active_slot');
UPDATE dispatch_offers SET status='ACCEPTED',accepted_at=offered_at WHERE id='00000000-0000-4000-8000-000000000020';
INSERT INTO dispatch_offers(id,order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000003',2);
SELECT pg_temp.must_fail($q$INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000004',1)$q$,'23505','one_active_order');
SELECT pg_temp.must_fail($q$INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000003',1)$q$,'23505','one_active_slot');
UPDATE dispatch_offers SET status='COMPLETED',closed_at=clock_timestamp() WHERE id='00000000-0000-4000-8000-000000000020';
INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000003',1);
UPDATE dispatch_offers SET status='REJECTED', closed_at=clock_timestamp() WHERE id='00000000-0000-4000-8000-000000000021';
INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000004',1);

-- Spatial plan check with realistic selectivity. No planner options are forced.
WITH actors AS (
 INSERT INTO users(role) SELECT 'RIDER' FROM generate_series(1,3000) RETURNING id
), profiles AS (
 INSERT INTO riders(id) SELECT id FROM actors RETURNING id
)
INSERT INTO rider_locations(rider_id,position)
SELECT id, ST_SetSRID(ST_Point(77.1 + row_number() OVER () * 0.0001,12),4326) FROM profiles;
INSERT INTO rider_locations(rider_id,position) VALUES ('00000000-0000-4000-8000-000000000004',ST_SetSRID(ST_Point(77.0005,12),4326));
ANALYZE rider_locations;
DO $$
DECLARE pickup geography := 'SRID=4326;POINT(77 12)'::geography;
        plan json;
        nearest uuid[];
BEGIN
 SELECT array_agg(rider_id ORDER BY ST_Distance(position::geography,pickup)) INTO nearest
 FROM rider_locations WHERE ST_DWithin(position::geography,pickup,120);
 IF nearest IS DISTINCT FROM ARRAY['00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000003']::uuid[] THEN RAISE EXCEPTION 'Bad nearest order or radius'; END IF;
 UPDATE rider_locations SET last_seen_at = statement_timestamp() - interval '60 seconds' WHERE rider_id='00000000-0000-4000-8000-000000000004';
 SELECT array_agg(rider_id) INTO nearest FROM rider_locations WHERE ST_DWithin(position::geography,pickup,120)
 AND last_seen_at > statement_timestamp() - interval '60 seconds';
 IF nearest IS DISTINCT FROM ARRAY['00000000-0000-4000-8000-000000000003']::uuid[] THEN RAISE EXCEPTION 'Stale rider was matched'; END IF;
 EXECUTE 'EXPLAIN (FORMAT JSON) SELECT rider_id FROM rider_locations WHERE ST_DWithin(position::geography,$1,120)' INTO plan USING pickup;
 IF plan::text NOT LIKE '%rider_position_gist%' THEN RAISE EXCEPTION 'GiST unused: %',plan; END IF;
END $$;
