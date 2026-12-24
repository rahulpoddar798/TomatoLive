import assert from 'node:assert/strict';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';
import { Database } from '../../dist/database/database.js';
import {
  users,
  restaurants,
  riders,
  riderSlots,
  orders,
  dispatchJobs,
  wgs84,
} from '../../dist/database/schema.js';

const queryFile = readFileSync(
  new URL('./invariants.sql', import.meta.url),
  'utf8',
);
const server = new URL(process.env.DATABASE_URL);
// Existing profiles exercise the baseline even when a developer enables surge locally.
process.env.ENABLE_SURGE = 'false';
const simulate = process.argv[2] === '--simulate';
const both =
  simulate &&
  process.argv[4] === '--both' &&
  ['load', 'batching'].includes(process.argv[3]);
if (simulate) {
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(server.hostname) &&
      !server.search,
    'Simulator requires a local database URL without query options',
  );
  assert.ok(
    (process.argv.length <= 4 || (both && process.argv.length === 5)) &&
      [
        'smoke',
        'timeout',
        'saturation',
        'load',
        'batching',
        'shortage',
        'surge',
      ].includes(process.argv[3] ?? 'smoke'),
    'Unknown simulator profile',
  );
  process.env.GEMINI_API_KEY = '';
  process.env.JWT_SECRET = (randomUUID() + randomUUID()).replaceAll('-', '');
  process.env.PAYMENT_WEBHOOK_SECRET = randomUUID();
  process.env.ENABLE_EVAL = 'true';
  process.env.ENABLE_BATCHING = String(both || process.argv[3] === 'batching');
  if (both || ['shortage', 'surge'].includes(process.argv[3])) {
    Object.assign(process.env, {
      ENABLE_SURGE: String(both || process.argv[3] === 'surge'),
      DISPATCH_RADIUS_METERS: '5000',
      SURGE_RADIUS_METERS: '8000',
      SURGE_MIN_WAITING: '3',
      SURGE_RETRY_CAP_SECONDS: '5',
    });
  }
}
const name = 'tomato_check_' + randomUUID().replaceAll('-', '');
const admin = new Client({ connectionString: server.href });
server.pathname = '/' + name;

function migrate() {
  execFileSync(process.execPath, ['dist/database/migrate.js'], {
    env: { ...process.env, DATABASE_URL: server.href },
    stdio: 'inherit',
    timeout: 60000,
    windowsHide: true,
  });
}

async function fixtures() {
  const database = new Database(server.href);
  try {
    return await database.db.transaction(async (tx) => {
      const [customer, restaurant, rider] = await tx
        .insert(users)
        .values([
          { role: 'CUSTOMER' },
          { role: 'RESTAURANT' },
          { role: 'RIDER' },
        ])
        .returning();
      const location = wgs84({ lat: 12, lng: 77 });
      const [kitchen] = await tx
        .insert(restaurants)
        .values({
          id: restaurant.id,
          name: 'Kitchen',
          pickup: location,
        })
        .returning();
      assert.deepEqual(kitchen.pickup, { x: 77, y: 12 });
      await tx.insert(riders).values({ id: rider.id });
      await tx
        .insert(riderSlots)
        .values([1, 2].map((slotNo) => ({ riderId: rider.id, slotNo })));
      const [first, second] = await tx
        .insert(orders)
        .values(
          [100, 200].map((total) => ({
            customerId: customer.id,
            restaurantId: kitchen.id,
            delivery: location,
            total,
            status: 'READY',
            paymentStatus: 'SUCCEEDED',
          })),
        )
        .returning();
      await tx
        .insert(dispatchJobs)
        .values({ orderId: first.id, kind: 'DISPATCH' });
      return { first: first.id, second: second.id, rider: rider.id };
    });
  } finally {
    await database.onApplicationShutdown();
  }
}

async function checkCompetition(a, b) {
  const { first, second, rider } = await fixtures();
  const claim =
    'SELECT id FROM dispatch_jobs WHERE run_at <= statement_timestamp() ORDER BY run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED';
  await a.query('BEGIN');
  const {
    rows: [job],
  } = await a.query(claim);
  assert.equal((await b.query(claim)).rowCount, 0);
  await a.query('DELETE FROM dispatch_jobs WHERE id=$1', [job.id]);
  await a.query('ROLLBACK');
  assert.deepEqual((await b.query(claim)).rows, [job]);
  console.log(
    'PASS: Drizzle point round trip, job exclusion and rollback recovery',
  );

  const offer =
    'INSERT INTO dispatch_offers(order_id,rider_id,slot_no) VALUES ($1,$2,$3)';
  const {
    rows: [{ pid }],
  } = await b.query('SELECT pg_backend_pid() AS pid');
  for (const [order, slot, constraint] of [
    [first, 2, 'one_active_order'],
    [second, 1, 'one_active_slot'],
  ]) {
    await a.query('BEGIN');
    await a.query(offer, [first, rider, 1]);
    // The second session must actually block before the first commits.
    const contender = b.query(offer, [order, rider, slot]).then(
      () => null,
      (err) => err,
    );
    let blocked = false;
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        const probe = await a.query(
          'SELECT pg_backend_pid()=ANY(pg_blocking_pids($1)) AS waiting',
          [pid],
        );
        if (probe.rows[0].waiting) {
          blocked = true;
          break;
        }
        await sleep(10);
      }
    } finally {
      await a.query('COMMIT');
    }
    const error = await contender;
    assert.ok(blocked, 'Contender never waited on the winning transaction');
    assert.equal(error?.code, '23505');
    assert.equal(error.constraint, constraint);
    await a.query(
      "UPDATE dispatch_offers SET status='CANCELLED',closed_at=clock_timestamp() WHERE status='PENDING'",
    );
    console.log('PASS: concurrent conflict on', constraint);
  }
}

async function verify() {
  const a = new Client({ connectionString: server.href });
  const b = new Client({
    connectionString: server.href,
    statement_timeout: 10000,
  });
  try {
    await a.connect();
    await b.connect();
    for (const client of [a, b]) {
      assert.equal(
        (await client.query('SELECT current_database() AS db')).rows[0].db,
        name,
      );
    }
    migrate();
    if (simulate) {
      const { simulateOrders } = await import('../../scripts/simulator/run.js');
      const profile = process.argv[3] ?? 'smoke';
      if (both && profile === 'load') {
        // Fail on any unintended pair, including pairs removed before the final audit.
        await a.query(
          'ALTER TABLE delivery_batches ADD CONSTRAINT no_implicit_batch CHECK (false)',
        );
      }
      await simulateOrders(server.href, a, profile, both);
      return;
    }
    if (process.argv.includes('--surge')) {
      const { checkSurge } = await import('../surge/verify.js');
      await checkSurge(server.href, a);
      return;
    }
    if (process.argv.includes('--batching')) {
      const { checkBatching } = await import('../batching/verify.js');
      await checkBatching(server.href, a);
      return;
    }
    if (process.argv.includes('--operations')) {
      const { checkOperations } = await import('../operations/verify.js');
      await checkOperations(server.href, a);
      return;
    }
    if (process.argv.includes('--support')) {
      const { checkSupport } = await import('../support/verify.js');
      await checkSupport(server.href, a);
      return;
    }
    if (process.argv.includes('--tracking')) {
      const { checkTracking } = await import('../tracking/verify.js');
      await checkTracking(server.href, a);
      return;
    }
    if (
      process.argv.includes('--dispatch') ||
      process.argv.includes('--recovery')
    ) {
      const { checkDispatch } = await import('../dispatch/verify.js');
      await checkDispatch(
        server.href,
        a,
        process.argv.includes('--recovery') ? b : undefined,
      );
      return;
    }
    if (process.argv.includes('--benchmark-location')) {
      const { benchmark } = await import('../location/benchmark.js');
      await benchmark(server.href, a);
      return;
    }
    const ledger = 'SELECT * FROM drizzle.__drizzle_migrations ORDER BY id';
    const applied = (await a.query(ledger)).rows;
    const journal = JSON.parse(
      readFileSync('migrations/meta/_journal.json', 'utf8'),
    );
    assert.equal(applied.length, journal.entries.length);
    migrate();
    assert.deepEqual((await a.query(ledger)).rows, applied);
    console.log('PASS: clean migration and unchanged ledger on rerun');
    await a.query('BEGIN');
    try {
      await a.query(queryFile);
    } finally {
      await a.query('ROLLBACK');
    }
    assert.equal((await a.query('SELECT id FROM users')).rowCount, 0);
    console.log(
      'PASS: enums, integrity, history, payments, idempotency, capacity, spatial plan',
    );
    await checkCompetition(a, b);
    const { checkAuth } = await import('../auth/http.js');
    await checkAuth(server.href, a);
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
}

await admin.connect();
try {
  await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0');
  try {
    await verify();
  } finally {
    await admin.query('DROP DATABASE ' + name);
  }
} finally {
  await admin.end();
}
