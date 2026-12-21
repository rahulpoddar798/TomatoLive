import assert from 'node:assert/strict';
import console from 'node:console';
import { sql } from 'drizzle-orm';
import { Database } from '../../dist/database/database.js';
import {
  online,
  radiusMeters,
  candidates,
} from '../../dist/location/availability.js';
import { LocationService } from '../../dist/location/location.service.js';
import process from 'node:process';

export async function checkLocations(app, db, data, adminToken) {
  assert.match(
    (await db.query('SELECT current_database() AS name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  const [rider, other] = data.riders;
  const ping = (payload, token = rider.token, id = rider.id) =>
    app.inject({
      method: 'POST',
      url: '/api/riders/' + id + '/location',
      payload,
      headers: token ? { authorization: 'Bearer ' + token } : {},
    });
  const read = async () =>
    (
      await db.query(
        'SELECT rider_id,ST_X(position) AS lng,ST_Y(position) AS lat,ST_SRID(position) AS srid,last_seen_at::text AS stamp FROM rider_locations WHERE rider_id=$1',
        [rider.id],
      )
    ).rows;
  await db.query('DELETE FROM rider_locations WHERE rider_id=$1', [rider.id]);
  assert.equal((await read()).length, 0);
  const point = { lat: 12.97, lng: 77.59 };
  for (const payload of [
    { lat: -90, lng: 180 },
    { lat: 90, lng: -180 },
    point,
  ]) {
    const res = await ping(payload);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(Object.keys(res.json()).sort(), [
      'last_seen_at',
      'rider_id',
    ]);
    assert.equal(res.json().rider_id, rider.id);
    const [row] = await read();
    assert.equal(row.lat, payload.lat);
    assert.equal(row.lng, payload.lng);
    assert.equal(new Date(row.stamp).toISOString(), res.json().last_seen_at);
  }
  const before = await read();
  const deny = async (promise, code) => {
    const res = await promise;
    assert.equal(res.statusCode, code);
    assert.equal(res.json().error.request_id, res.headers['x-request-id']);
  };
  await deny(ping(point, null), 401);
  await deny(ping(point, 'bad'), 401);
  for (const token of [
    other.token,
    adminToken,
    data.customers[0].token,
    data.restaurants[0].token,
  ])
    await deny(ping(point, token), 403);
  await deny(ping(point, rider.token, 'invalid'), 400);
  for (const bad of [
    {},
    { lat: 1 },
    { ...point, lat: '12' },
    { ...point, lng: null },
    { ...point, lat: 91 },
    { ...point, lng: -181 },
    { ...point, last_seen_at: '2099-01-01' },
    { ...point, rider_id: other.id },
  ])
    await deny(ping(bad), 400);
  assert.deepEqual(await read(), before);
  console.log(
    'PASS: rider-only first and repeat pings, coordinates, error IDs and rejection without mutation',
  );
  const store = app.get(Database).db;
  const isOnline = async () =>
    (
      await store.execute(
        sql`SELECT ${online} AS fresh FROM rider_locations WHERE rider_id=${rider.id}`,
      )
    ).rows[0].fresh;
  assert.equal(await isOnline(), true);
  const boundary = await store.execute(sql`
 SELECT seconds,${online} AS fresh FROM
 (SELECT seconds,statement_timestamp()-seconds*interval '1 second' AS last_seen_at
 FROM (VALUES (59),(60),(61)) ages(seconds)) rider_locations ORDER BY seconds`);
  assert.deepEqual(
    boundary.rows.map((row) => row.fresh),
    [true, false, false],
  );
  await db.query(
    "UPDATE rider_locations SET last_seen_at=statement_timestamp()-interval '60 seconds' WHERE rider_id=$1",
    [rider.id],
  );
  assert.equal(await isOnline(), false);
  const clock = async () =>
    (await db.query('SELECT clock_timestamp() AS t')).rows[0].t.getTime();
  const start = await clock();
  const replies = await Promise.all(
    Array.from({ length: 10 }, (_, i) => ping({ lat: i, lng: 100 + i })),
  );
  const end = await clock();
  for (const res of replies) {
    assert.equal(res.statusCode, 200);
    const seen = Date.parse(res.json().last_seen_at);
    assert.ok(start <= seen && seen <= end);
  }
  const latest = await read();
  assert.equal(latest.length, 1);
  const row = latest[0];
  assert.equal(row.srid, 4326);
  assert.equal(row.lng, 100 + row.lat);
  assert.equal(
    new Date(row.stamp).getTime(),
    Math.max(...replies.map((r) => Date.parse(r.json().last_seen_at))),
  );
  assert.equal(await isOnline(), true);
  const last = await ping(point);
  assert.equal(last.statusCode, 200);
  assert.equal((await read())[0].lat, point.lat);
  console.log(
    'PASS: WGS84, concurrent pings, server timestamps, 59/60/61-second cutoff and recovery',
  );
  assert.equal(radiusMeters(undefined), 5000);
  assert.equal(radiusMeters('1234'), 1234);
  for (const invalid of [
    '',
    '0',
    '-3',
    '1.2',
    '2km',
    '1e4',
    '9007199254740992',
  ])
    assert.throws(() => radiusMeters(invalid));
  const batch = await app.inject({
    method: 'POST',
    url: '/api/eval/actors',
    payload: {
      riders: 6,
      restaurants: 1,
      customers: 1,
      near: { lat: -40, lng: 30 },
      rider_capacity: 2,
    },
  });
  assert.equal(batch.statusCode, 200);
  const {
    riders,
    restaurants: [restaurant],
    customers: [customer],
  } = batch.json();
  const ids = riders.map((r) => r.id);
  const [near, a, b, edge, far, stale] = ids;
  await db.query(
    'UPDATE restaurants SET pickup=ST_SetSRID(ST_Point(30,-40),4326) WHERE id=$1',
    [restaurant.id],
  );
  await db.query(
    `UPDATE rider_locations l SET position=ST_Project(r.pickup::geography,p.meters,0)::geometry,
 last_seen_at=clock_timestamp()-CASE WHEN p.id=$3 THEN interval '60 seconds' ELSE interval '0 seconds' END
 FROM restaurants r, unnest($1::uuid[],ARRAY[100,1200,1200,5000,5000.0005,10]::float8[]) p(id,meters)
 WHERE r.id=$2 AND l.rider_id=p.id`,
    [ids, restaurant.id, stale],
  );
  const search = async (radius = 5000) =>
    (await store.execute(candidates(restaurant.id, radius))).rows;
  const matches = async (radius) =>
    (await search(radius)).map((r) => r.rider_id);
  const ties = [a, b].sort();
  assert.deepEqual(await matches(), [near, ...ties, edge]);
  assert.deepEqual(await matches(1000), [near]);
  assert.deepEqual(await matches(5100), [near, ...ties, edge, far]);
  const service = app.get(LocationService);
  assert.deepEqual(
    await service.nearest(restaurant.id),
    await search(radiusMeters(process.env.DISPATCH_RADIUS_METERS)),
  );
  const reserve = async (slot, status) =>
    db.query(
      `
 WITH placed AS (INSERT INTO orders(customer_id,restaurant_id,delivery,total,status,payment_status)
 SELECT $1,id,pickup,550,'READY','SUCCEEDED' FROM restaurants WHERE id=$2 RETURNING id)
 INSERT INTO dispatch_offers(order_id,rider_id,slot_no,status,accepted_at)
 SELECT id,$3,$4,$5::offer_status,CASE WHEN $5::offer_status='ACCEPTED' THEN clock_timestamp() END FROM placed`,
      [customer.id, restaurant.id, near, slot, status],
    );
  await reserve(1, 'PENDING');
  assert.deepEqual(await matches(), [near, ...ties, edge]);
  await reserve(2, 'ACCEPTED');
  assert.deepEqual(await matches(), [...ties, edge]);
  await db.query(
    "UPDATE dispatch_offers SET status='CANCELLED',closed_at=clock_timestamp() WHERE rider_id=$1 AND slot_no=1",
    [near],
  );
  assert.deepEqual(await matches(), [near, ...ties, edge]);
  console.log(
    'PASS: configurable radius, 5000 m boundary, stale exclusion, ties, partial capacity, full occupancy and release',
  );
  await db.query(`WITH actors AS (
 INSERT INTO users(role) SELECT 'RIDER' FROM generate_series(1,3000) RETURNING id
 ), profiles AS (
 INSERT INTO riders(id) SELECT id FROM actors RETURNING id
 ), slots AS (
 INSERT INTO rider_slots(rider_id,slot_no) SELECT id,1 FROM profiles RETURNING rider_id
 )
 INSERT INTO rider_locations(rider_id,position)
 SELECT rider_id, ST_SetSRID(ST_Point(30.2+row_number() OVER ()*0.0001,-40),4326) FROM slots`);
  await db.query(
    'ANALYZE rider_locations; ANALYZE rider_slots; ANALYZE restaurants',
  );
  const plan = await store.execute(
    sql`EXPLAIN (ANALYZE, FORMAT JSON) ${candidates(restaurant.id, 5000)}`,
  );
  assert.match(JSON.stringify(plan.rows), /rider_position_gist/);
  assert.deepEqual(await matches(), [near, ...ties, edge]);
  console.log(
    'PASS: actual candidate query uses rider_position_gist with 3000 additional distant riders',
  );
  const spec = (await app.inject({ url: '/docs-json' })).json();
  const routes = spec.paths['/api/riders/{id}/location'];
  assert.deepEqual(Object.keys(routes), ['post']);
  assert.deepEqual(routes.post.security, [{ bearer: [] }]);
  assert.equal(
    routes.post.requestBody.content['application/json'].schema.$ref,
    '#/components/schemas/Coordinates',
  );
  assert.equal(
    routes.post.responses['200'].content['application/json'].schema.$ref,
    '#/components/schemas/PingResponse',
  );
  const schemas = spec.components.schemas;
  assert.deepEqual(schemas.Coordinates.required.sort(), ['lat', 'lng']);
  assert.deepEqual(schemas.PingResponse.required.sort(), [
    'last_seen_at',
    'rider_id',
  ]);
  assert.equal(
    schemas.PingResponse.properties.last_seen_at.format,
    'date-time',
  );
  for (const code of [400, 401, 403, 404])
    assert.ok(routes.post.responses[code]);
  console.log(
    'PASS: location OpenAPI, bearer protection, request fields and private response',
  );
}
