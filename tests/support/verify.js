import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../dist/app.js';
import { Database } from '../../dist/database/database.js';
import { Snapshots } from '../../dist/tracking/snapshot.js';
import { OrderTools, sanitize } from '../../dist/support/tools.js';
import { Gemini } from '../../dist/support/gemini.js';
import { Tokens } from '../../dist/auth/tokens.js';
import { deliver, success } from '../payments/http.js';

export async function checkSupport(databaseUrl, db) {
  process.env.ENABLE_EVAL = 'true';
  const live = process.argv.includes('--live-gemini');
  if (!live) delete process.env.GEMINI_API_KEY;
  else if (!process.env.GEMINI_API_KEY?.trim())
    throw new Error('Live test requires a private GEMINI_API_KEY');
  const app = await createApp({ databaseUrl, port: 0 });
  try {
    await app.init();
    const post = async (url, user, payload, code = 200) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/' + url,
        headers: {
          'idempotency-key': randomUUID(),
          ...(user ? { authorization: 'Bearer ' + user.token } : {}),
        },
        payload,
      });
      assert.equal(res.statusCode, code, url);
      if (code >= 400)
        assert.equal(res.json().error.request_id, res.headers['x-request-id']);
      return res.json();
    };
    const near = { lat: 12, lng: 77 };
    const {
      customers: [customer, other],
      restaurants: [kitchen],
      riders: [rider],
    } = await post('eval/actors', null, {
      customers: 2,
      restaurants: 1,
      riders: 1,
      rider_capacity: 2,
      near,
    });
    const place = async (who = customer) =>
      (
        await post(
          'orders',
          who,
          {
            restaurant_id: kitchen.id,
            delivery: { lat: 12.01, lng: 77 },
            items: [{ name: 'Rice', quantity: 1, unit_price: 550 }],
          },
          201,
        )
      ).id;
    const pay = async (id) =>
      assert.equal((await deliver(app, success(id))).statusCode, 200);
    const change = (id, status, user = kitchen, code) =>
      post('orders/' + id + '/status', user, { status }, code);
    const id = await place();

    const owner = { id: customer.id, role: 'CUSTOMER' };
    const tools = new OrderTools(app.get(Database), app.get(Snapshots));
    await assert.rejects(tools.bind({ ...owner, id: other.id }, id), {
      status: 403,
    });
    await assert.rejects(tools.bind({ ...owner, role: 'ADMIN' }, id), {
      status: 403,
    });
    await assert.rejects(tools.bind(owner, randomUUID()), { status: 404 });
    const run = await tools.bind(owner, id);
    const placed = await run('get_order_tracking');
    assert.equal(placed.tracking.status, 'PLACED');
    assert.equal(placed.tracking.eta_seconds, null);
    await pay(id);
    await change(id, 'ACCEPTED');
    const facts = await run('get_delay_analysis');
    assert.ok(facts.tracking.eta_seconds > 0);
    assert.equal(facts.history.payment, 'SUCCEEDED');
    assert.ok(facts.history.stage_at);
    assert.equal(facts.history.expired, false);
    assert.equal(
      sanitize(
        'Where is my order? ' +
          id +
          ' 12.9,77.41 name@example.org ' +
          customer.token,
      ),
      'where is my order',
    );
    assert.doesNotMatch(JSON.stringify(facts), /location|lat"|lng"|_id/);
    console.log(
      'PASS: authorized bound tools reread current ETA and history, deny other actors and exclude identifiers',
    );
    const ask = (who, order_id, question, code = 200) =>
      post('support/ask', who, { order_id, question }, code);
    const where = 'Where is my order?',
      why = 'Why is my order late?';
    const gemini = app.get(Gemini);
    if (live) {
      const status = await ask(customer, id, where);
      assert.equal(status.source, 'gemini', 'Tracking selection fell back');
      assert.equal(status.status, 'ACCEPTED');
      assert.equal(status.delay_reason, null);
      console.log('PASS: live Gemini tracking function selected');
      await change(id, 'READY');
      await db.query(
        "UPDATE orders SET promised_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",
        [id],
      );
      const analysis = await ask(customer, id, why);
      assert.equal(analysis.source, 'gemini', 'Delay selection fell back');
      assert.equal(analysis.delay_reason, 'RIDER_UNAVAILABLE');
      console.log('PASS: live Gemini delay function selected');
      return;
    }
    let calls = 0;
    const mock = new Gemini(
      { GEMINI_API_KEY: 'synthetic' },
      async (_, init) => {
        calls++;
        const { input } = JSON.parse(init.body);
        assert.ok(!input.includes(id));
        const name = input.includes('why')
          ? 'get_delay_analysis'
          : 'get_order_tracking';
        return globalThis.Response.json({
          steps: [{ type: 'function_call', name, arguments: {} }],
        });
      },
    );
    gemini.choose = mock.choose.bind(mock);
    await ask(null, id, where, 401);
    for (const user of [other, kitchen, rider]) await ask(user, id, where, 403);
    await ask(customer, randomUUID(), where, 404);
    await ask(customer, 'bad', where, 400);
    for (const q of ['   ', null, 'a'.repeat(501), false])
      await ask(customer, id, q, 400);
    await post(
      'support/ask',
      customer,
      { order_id: id, question: where, status: 'DELIVERED' },
      400,
    );
    assert.equal(calls, 0);
    const answer = await ask(customer, id, where);
    assert.deepEqual(Object.keys(answer).sort(), [
      'answer',
      'delay_reason',
      'eta_seconds',
      'grounded',
      'source',
      'status',
    ]);
    assert.equal(answer.status, 'ACCEPTED');
    assert.equal(answer.source, 'gemini');
    assert.equal(answer.grounded, true);
    assert.ok(answer.eta_seconds > 0);
    assert.equal(answer.delay_reason, null);
    const normal = await ask(customer, id, why);
    assert.equal(normal.delay_reason, 'NO_DELAY');
    assert.equal(normal.source, 'gemini');
    assert.equal(calls, 2);
    console.log(
      'PASS: customer support contract, validation, ownership before model calls, both intents',
    );
    const list = async (user, expected = 200) => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/admin/support/delays',
        headers: user ? { authorization: 'Bearer ' + user.token } : {},
      });
      assert.equal(res.statusCode, expected);
      return res.json().assessments;
    };
    const admin = {
      token: await app.get(Tokens).issue({ id: randomUUID(), role: 'ADMIN' }),
    };
    await list(null, 401);
    for (const user of [customer, kitchen, rider]) await list(user, 403);
    await ask(admin, id, why, 403);
    assert.equal((await list(admin)).length, 1);
    await change(id, 'READY');
    await db.query(
      "UPDATE orders SET promised_at=clock_timestamp()-interval '5 minutes' WHERE id=$1",
      [id],
    );
    const late = await ask(customer, id, why);
    assert.equal(late.delay_reason, 'RIDER_UNAVAILABLE');
    assert.match(late.answer, /No rider has accepted/);
    const saved = await list(admin);
    assert.equal(saved.length, 2);
    assert.equal(saved[0].order_id, id);
    assert.equal(saved[0].reason, late.delay_reason);
    assert.equal(saved[0].evidence.late, true);
    assert.equal(saved[0].evidence.status, 'READY');
    assert.ok(saved[0].evidence.stage_at);
    assert.equal(saved[1].reason, 'NO_DELAY');
    for (const value of [customer.id, customer.token, why, 'lat"', 'lng"'])
      assert.ok(!JSON.stringify(saved).includes(value));
    await db.query(
      "INSERT INTO delay_classifications(order_id,reason,evidence) SELECT $1,'UNKNOWN','{}' FROM generate_series(1,51)",
      [id],
    );
    assert.equal((await list(admin)).length, 50);
    console.log(
      'PASS: on-demand evidence, admin restrictions, bounded history, no raw prompts or coordinates',
    );
    const second = await place(other);
    const [a, b] = await Promise.all([
      ask(customer, id, where),
      ask(other, second, why),
    ]);
    assert.equal(a.status, 'READY');
    assert.equal(b.status, 'PLACED');
    assert.equal(b.delay_reason, 'PAYMENT_PENDING');
    assert.equal((await list(admin))[0].order_id, second);
    gemini.choose = async () => {
      throw Error('unavailable');
    };
    const fallback = await ask(customer, id, why);
    assert.equal(fallback.source, 'fallback');
    assert.equal(fallback.delay_reason, 'RIDER_UNAVAILABLE');
    await change(id, 'CANCELLED');
    assert.equal((await ask(customer, id, where)).status, 'CANCELLED');
    const { paths, components } = (await app.inject('/docs-json')).json();
    const operation = paths['/api/support/ask'].post;
    assert.deepEqual(operation.security, [{ bearer: [] }]);
    assert.deepEqual(
      Object.keys(components.schemas.Answer.properties).sort(),
      Object.keys(answer).sort(),
    );
    assert.equal(
      components.schemas.Question.properties.question.maxLength,
      500,
    );
    assert.deepEqual(paths['/api/admin/support/delays'].get.security, [
      { bearer: [] },
    ]);
    for (const code of [200, 400, 401, 403, 404])
      assert.ok(operation.responses[code]);
    console.log(
      'PASS: concurrent customers, provider outage, subsequent cancellation and OpenAPI',
    );
  } finally {
    await app.close();
  }
}
