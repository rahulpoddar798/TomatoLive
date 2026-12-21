import { Logger, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';

export class Database implements OnApplicationShutdown {
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2000,
      query_timeout: 3000,
      max: 10,
    });
    // Idle connections can disappear when the server restarts.
    this.pool.on('error', () =>
      Logger.warn('Idle connection lost', 'Database'),
    );
  }

  async checkSpatialConnection(): Promise<void> {
    await this.pool.query('SELECT PostGIS_Version()');
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
