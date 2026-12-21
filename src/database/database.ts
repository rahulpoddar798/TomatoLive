import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema.js';

export class Database implements OnApplicationShutdown {
  private readonly pool: Pool;
  readonly db: NodePgDatabase<typeof schema>;

  constructor(private readonly databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2000,
      query_timeout: 3000,
      max: 10,
    });
    this.db = drizzle(this.pool, { schema });
    // Idle connections can disappear when the server restarts.
    this.pool.on('error', () =>
      Logger.warn('Idle connection lost', 'Database'),
    );
  }

  listener() {
    return new Client({
      connectionString: this.databaseUrl,
      application_name: 'tomato_tracking',
      connectionTimeoutMillis: 2000,
      keepAlive: true,
    });
  }

  async checkSpatialConnection(): Promise<void> {
    await this.db.execute(sql`SELECT PostGIS_Version()`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
