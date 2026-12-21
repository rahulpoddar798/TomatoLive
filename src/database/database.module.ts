import { DynamicModule, Module } from '@nestjs/common';
import { Database } from './database.js';

@Module({})
export class DatabaseModule {
  static forRoot(databaseUrl: string): DynamicModule {
    return {
      global: true,
      module: DatabaseModule,
      providers: [
        { provide: Database, useFactory: () => new Database(databaseUrl) },
      ],
      exports: [Database],
    };
  }
}
