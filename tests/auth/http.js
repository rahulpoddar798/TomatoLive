import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import console from 'node:console';
import process from 'node:process';
import { createApp } from '../../dist/app.js';
import { checkOrders } from '../orders/http.js';
import { checkLocations } from '../location/http.js';

// Run only on the throwaway database created by the database verifier.
export async function checkAuth(databaseUrl, db) {
  assert.match(
    (await db.query('SELECT current_database() AS name')).rows[0].name,
    /^tomato_check_[a-f0-9]{32}$/,
  );
  const settings = { databaseUrl, port: 0 };
  const before = process.env.ENABLE_EVAL;
  delete process.env.ENABLE_EVAL;
  const off = await createApp(settings);
  try {
    await off.init();
    assert.equal(
      (
        await off.inject({
          method: 'POST',
          url: '/api/eval/actors',
          payload: {},
        })
      ).statusCode,
      404,
    );
    assert.ok(
      !(await off.inject({ url: '/docs-json' })).json().paths[
        '/api/eval/actors'
      ],
    );
  } finally {
    await off.close();
  }
  process.env.ENABLE_EVAL = 'true';
  const app = await createApp(settings);
  if (before === undefined) delete process.env.ENABLE_EVAL;
  else process.env.ENABLE_EVAL = before;
  try {
    await app.init();
    const get = (url, token) =>
      app.inject({ url, headers: { authorization: 'Bearer ' + token } });
    const login = (payload) =>
      app.inject({ url: '/api/auth/login', method: 'POST', payload });
    const send = (payload) =>
      app.inject({ url: '/api/eval/actors', method: 'POST', payload });
    const me = '/api/auth/me';
    assert.equal((await app.inject({ url: me })).statusCode, 401);
    assert.equal((await get(me, 'bad')).statusCode, 401);
    const email = randomUUID() + '@example.com';
    const password = randomUUID();
    const admin = JSON.parse(
      execFileSync(
        process.execPath,
        ['dist/auth/provision.js', 'ADMIN', email],
        {
          input: password + '\n',
          env: { ...process.env, DATABASE_URL: databaseUrl },
          encoding: 'utf8',
          windowsHide: true,
          timeout: 60000,
        },
      ),
    );
    const session = await login({ email, password });
    assert.equal(session.statusCode, 200);
    const token = session.json().token;
    assert.deepEqual((await get(me, token)).json(), admin);
    assert.equal((await login({ email, password: 'wrong' })).statusCode, 401);
    assert.equal(
      (await login({ email, password, role: 'ADMIN' })).statusCode,
      400,
    );
    const spec = (await app.inject({ url: '/docs-json' })).json();
    assert.equal(spec.components.securitySchemes.bearer.scheme, 'bearer');
    assert.deepEqual(spec.paths[me].get.security, [{ bearer: [] }]);
    assert.ok(spec.paths['/api/eval/actors'].post.responses['200']);
    const empty = {
      riders: 0,
      restaurants: 0,
      customers: 0,
      near: { lat: 12, lng: 77 },
      rider_capacity: 2,
    };
    assert.deepEqual((await send(empty)).json(), {
      riders: [],
      customers: [],
      restaurants: [],
    });
    for (const bad of [
      { riders: -1 },
      { near: { lat: 91, lng: 0 } },
      { near: { ...empty.near, role: 'ADMIN' } },
      { customers: '1' },
      { admins: 1 },
      { rider_capacity: 0 },
    ]) {
      const res = await send({ ...empty, ...bad });
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.request_id, res.headers['x-request-id']);
    }
    const payload = { ...empty, riders: 2, restaurants: 1, customers: 1 };
    const result = await send(payload);
    assert.equal(result.statusCode, 200);
    const data = result.json();
    assert.deepEqual(Object.keys(data).sort(), [
      'customers',
      'restaurants',
      'riders',
    ]);
    const ids = [];
    for (const [key, role] of Object.entries({
      riders: 'RIDER',
      restaurants: 'RESTAURANT',
      customers: 'CUSTOMER',
    })) {
      assert.equal(data[key].length, payload[key]);
      for (const actor of data[key]) {
        ids.push(actor.id);
        assert.deepEqual(
          Object.keys(actor).sort(),
          key === 'riders' ? ['capacity', 'id', 'token'] : ['id', 'token'],
        );
        assert.deepEqual((await get(me, actor.token)).json(), {
          id: actor.id,
          role,
        });
      }
    }
    assert.equal(
      (await db.query('select id from users where id=ANY($1::uuid[])', [ids]))
        .rowCount,
      4,
    );
    const [rider, other] = data.riders;
    const path = '/api/riders/' + rider.id;
    for (const jwt of [rider.token, token])
      assert.deepEqual((await get(path, jwt)).json(), {
        id: rider.id,
        capacity: 2,
      });
    for (const actor of [other, data.customers[0], data.restaurants[0]])
      assert.equal((await get(path, actor.token)).statusCode, 403);
    const fresh = await db.query(
      `
      SELECT rider_id FROM rider_locations
      WHERE rider_id=ANY($1::uuid[]) AND last_seen_at>clock_timestamp()-interval '60 seconds'
      AND ST_DWithin(position::geography,'SRID=4326;POINT(77 12)'::geography,500)
    `,
      [ids],
    );
    assert.equal(fresh.rowCount, 2);
    const kitchens = await db.query(
      "SELECT id FROM restaurants WHERE id=ANY($1::uuid[]) AND ST_DWithin(pickup::geography,'SRID=4326;POINT(77 12)'::geography,500)",
      [ids],
    );
    assert.equal(kitchens.rowCount, 1);
    const second = (await send(payload)).json();
    for (const actor of Object.values(second).flat())
      assert.ok(!ids.includes(actor.id));
    const count = async () =>
      (await db.query('select count(*) from users')).rows[0].count;
    const previous = await count();
    await db.query(
      'ALTER TABLE rider_slots ADD CONSTRAINT fail_test CHECK(slot_no < 1) NOT VALID',
    );
    try {
      assert.equal((await send(payload)).statusCode, 500);
    } finally {
      await db.query('ALTER TABLE rider_slots DROP CONSTRAINT fail_test');
    }
    assert.equal(await count(), previous);
    console.log(
      'PASS: CLI login, guards, ownership, validation, flag, fixtures, fresh locations, Swagger and batch rollback',
    );
    await checkLocations(app, db, data, token);
    await checkOrders(app, db, { ...admin, token });
  } finally {
    await app.close();
  }
}
