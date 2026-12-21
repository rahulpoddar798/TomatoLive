import { createHmac, randomUUID } from 'node:crypto';
import process from 'node:process';

const [orderId, price, id = randomUUID()] = process.argv.slice(2);
const amount = Number(price);
const secret = process.env.PAYMENT_WEBHOOK_SECRET;
const port = process.env.PORT ?? '3000';
if (
  !secret?.trim() ||
  !orderId ||
  !Number.isInteger(amount) ||
  amount < 1 ||
  amount > 2147483647 ||
  !/^\d{1,5}$/.test(port) ||
  Number(port) < 1 ||
  Number(port) > 65535
) {
  throw new Error(
    'Set PAYMENT_WEBHOOK_SECRET and PORT. Usage: npm run payment:send -- <order_id> <amount> [event_id]',
  );
}
const body = JSON.stringify({
  id,
  type: 'payment.succeeded',
  data: { order_id: orderId, amount },
});
const t = Math.floor(Date.now() / 1000);
const mac = createHmac('sha256', secret)
  .update(t + '.' + body)
  .digest('hex');
const response = await globalThis.fetch(
  'http://127.0.0.1:' + port + '/api/payments/webhook',
  {
    method: 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': 't=' + t + ',v1=' + mac,
    },
    body,
  },
);
process.stdout.write(
  JSON.stringify({
    status: response.status,
    id,
    result: await response.json(),
  }) + '\n',
);
if (!response.ok) process.exitCode = 1;
