import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { readSettings } from '../config/settings.js';

const { databaseUrl } = readSettings(process.env);
const client = new Client({
  connectionString: databaseUrl,
  connectionTimeoutMillis: 10000,
});
await client.connect();
try {
  // Serialize migration runners on one session. Closing the session releases the lock.
  await client.query(
    "SELECT pg_advisory_lock(hashtext('tomato_live_migrations'))",
  );
  await migrate(drizzle(client), {
    migrationsFolder: fileURLToPath(
      new URL('../../migrations/', import.meta.url),
    ),
  });
} finally {
  await client.end();
}
