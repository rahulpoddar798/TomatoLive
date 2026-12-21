import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import process from 'node:process';
import console from 'node:console';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { URL } from 'node:url';

function sign(raw, t = Math.floor(Date.now() / 1000)) {
  return (
    't=' +
    t +
    ',v1=' +
    createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(t + '.' + raw)
      .digest('hex')
  );
}
export const success = (order_id, id = randomUUID()) => ({
  id,
  type: 'payment.succeeded',
  data: { order_id, amount: 550 },
});
async function post(app, payload, signature) {
  const res = await app.inject({
    url: '/api/payments/webhook',
    method: 'POST',
    payload,
    headers: {
      'content-type': 'application/json',
      ...(signature ? { 'x-signature': signature } : {}),
    },
  });
  if (res.statusCode >= 400)
    assert.equal(res.json().error.request_id, res.headers['x-request-id']);
  return res;
}
export const deliver = (app, event) => {
  const raw = JSON.stringify(event);
  return post(app, raw, sign(raw));
};

export async function checkPayments(app, db, { fresh, accept, cancel }) {
  const id = await fresh('webhook');
  const event = success(id, 'evt-café');
  const raw = ' ' + JSON.stringify(event, null, 2) + '\r\n';
  const state = async (orderId) =>
    (
      await db.query(
        'SELECT status,payment_status,(SELECT count(*)::int FROM payment_events WHERE order_id=$1) AS payments,(SELECT count(*)::int FROM order_events WHERE order_id=$1) AS events FROM orders WHERE id=$1',
        [orderId],
      )
    ).rows[0];
  const pending = {
    status: 'PLACED',
    payment_status: 'PENDING',
    payments: 0,
    events: 1,
  };
  for (const header of [
    undefined,
    'broken',
    sign(raw.trim()),
    sign(raw, Math.floor(Date.now() / 1000) - 301),
    sign(raw, Math.floor(Date.now() / 1000) + 600),
  ])
    assert.equal((await post(app, raw, header)).statusCode, 401);
  const badData = [
    null,
    [],
    {},
    ...['550', 0, -1, 1.5, 2147483648].map((amount) => ({
      ...event.data,
      amount,
    })),
    { ...event.data, order_id: 'oops' },
    { ...event.data, extra: true },
  ];
  for (const changes of [
    { id: '' },
    { id: ' ' },
    { id: 'a\0b' },
    { id: 1 },
    { type: 'payment.failed' },
    { extra: true },
    ...badData.map((data) => ({ data })),
  ])
    assert.equal(
      (await deliver(app, { ...event, ...changes })).statusCode,
      400,
    );
  assert.equal((await post(app, '{', sign('{'))).statusCode, 400);
  assert.deepEqual(await state(id), pending);
  console.log(
    'PASS: webhook signature, payload validation, request IDs and no invalid writes',
  );
  assert.equal((await deliver(app, success(randomUUID()))).statusCode, 404);
  assert.equal(
    (await deliver(app, { ...event, data: { ...event.data, amount: 549 } }))
      .statusCode,
    409,
  );
  assert.deepEqual(await state(id), pending);
  await db.query(
    "ALTER TABLE order_events ADD CONSTRAINT fail_payment_history CHECK(kind <> 'PAYMENT_SUCCEEDED') NOT VALID",
  );
  try {
    assert.equal((await post(app, raw, sign(raw))).statusCode, 500);
  } finally {
    await db.query(
      'ALTER TABLE order_events DROP CONSTRAINT fail_payment_history',
    );
  }
  assert.deepEqual(await state(id), pending);
  const ok = await post(app, raw, sign(raw));
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json(), { received: true });
  const paid = {
    status: 'PLACED',
    payment_status: 'SUCCEEDED',
    payments: 1,
    events: 2,
  };
  assert.deepEqual(await state(id), paid);
  assert.equal((await post(app, raw, sign(raw))).statusCode, 409);
  assert.equal((await deliver(app, success(id))).statusCode, 409);
  assert.deepEqual(await state(id), paid);
  const other = await fresh('reused-id');
  assert.equal((await deliver(app, success(other, event.id))).statusCode, 409);
  assert.deepEqual(await state(other), pending);
  const row = (
    await db.query(
      "SELECT p.provider_event_id,p.amount,p.type,e.actor_id,e.previous_status,e.status FROM payment_events p JOIN order_events e ON e.order_id=p.order_id WHERE p.order_id=$1 AND e.kind='PAYMENT_SUCCEEDED'",
      [id],
    )
  ).rows;
  assert.deepEqual(row, [
    {
      provider_event_id: event.id,
      amount: 550,
      type: event.type,
      actor_id: null,
      previous_status: 'PLACED',
      status: 'PLACED',
    },
  ]);
  console.log(
    'PASS: exact amount, atomic payment and history, rollback, retry and duplicate rejection',
  );
  assert.equal((await accept(id)).statusCode, 200);
  assert.equal((await deliver(app, event)).statusCode, 409);
  assert.deepEqual(await state(id), { ...paid, status: 'ACCEPTED', events: 3 });
  const late = await fresh('late-payment');
  assert.equal((await cancel(late)).statusCode, 200);
  assert.equal((await deliver(app, success(late))).statusCode, 409);
  assert.deepEqual(await state(late), {
    ...pending,
    status: 'CANCELLED',
    events: 2,
  });
  for (const sameId of [true, false]) {
    const target = await fresh('payment-race-' + sameId);
    const repeated = success(target);
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () =>
        deliver(app, sameId ? repeated : success(target)),
      ),
    );
    assert.deepEqual(
      attempts.map((res) => res.statusCode).sort(),
      [200, 409, 409, 409, 409, 409, 409, 409],
    );
    assert.deepEqual(await state(target), paid);
  }
  const shared = randomUUID();
  const pair = [await fresh('shared-a'), await fresh('shared-b')];
  const results = await Promise.all(
    pair.map((orderId) => deliver(app, success(orderId, shared))),
  );
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
  for (const [i, result] of results.entries())
    assert.deepEqual(
      await state(pair[i]),
      result.statusCode === 200 ? paid : pending,
    );
  const accepting = await fresh('accept-with-payment');
  const [attempt, payment] = await Promise.all([
    accept(accepting),
    deliver(app, success(accepting)),
  ]);
  assert.equal(payment.statusCode, 200);
  assert.ok([200, 409].includes(attempt.statusCode));
  if (attempt.statusCode === 409)
    assert.equal((await accept(accepting)).statusCode, 200);
  assert.deepEqual(
    (
      await db.query(
        'SELECT status FROM order_events WHERE order_id=$1 ORDER BY id',
        [accepting],
      )
    ).rows.map((r) => r.status),
    ['PLACED', 'PLACED', 'ACCEPTED'],
  );
  assert.deepEqual(await state(accepting), {
    ...paid,
    status: 'ACCEPTED',
    events: 3,
  });
  const cancelling = await fresh('cancel-with-payment');
  const [charge, cancellation] = await Promise.all([
    deliver(app, success(cancelling)),
    cancel(cancelling),
  ]);
  assert.equal(cancellation.statusCode, 200);
  assert.ok([200, 409].includes(charge.statusCode));
  const expected = charge.statusCode === 200 ? paid : pending;
  assert.deepEqual(await state(cancelling), {
    ...expected,
    status: 'CANCELLED',
    events: expected.events + 1,
  });
  assert.equal((await deliver(app, success(cancelling))).statusCode, 409);
  console.log(
    'PASS: payment races, global event IDs, restaurant acceptance and cancellation ordering',
  );
  const spec = (await app.inject({ url: '/docs-json' })).json();
  const operation = spec.paths['/api/payments/webhook'].post;
  assert.ok(!operation.security?.length);
  assert.ok(
    operation.parameters.some(
      (p) => p.in === 'header' && p.name === 'X-Signature' && p.required,
    ),
  );
  assert.equal(
    operation.requestBody.content['application/json'].schema.$ref,
    '#/components/schemas/PaymentEvent',
  );
  assert.deepEqual(spec.components.schemas.PaymentData.required.sort(), [
    'amount',
    'order_id',
  ]);
  assert.deepEqual(spec.components.schemas.PaymentEvent.required.sort(), [
    'data',
    'id',
    'type',
  ]);
  for (const code of [200, 400, 401, 404, 409])
    assert.ok(operation.responses[code]);
  const local = await fresh('helper');
  await app.listen(0, '127.0.0.1');
  const port = new URL(await app.getUrl()).port;
  assert.ok(port);
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['scripts/send-payment.js', local, '550', 'cli-event'],
    { env: { ...process.env, PORT: port }, timeout: 20000, windowsHide: true },
  );
  assert.deepEqual(JSON.parse(stdout), {
    status: 200,
    id: 'cli-event',
    result: { received: true },
  });
  assert.deepEqual(await state(local), paid);
  console.log('PASS: payment OpenAPI and signed CLI over loopback HTTP');
}
