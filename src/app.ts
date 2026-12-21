import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { randomUUID } from 'node:crypto';
import { LogController } from 'fastify';
import { ApiExceptionFilter } from './http/api-exception.filter.js';
import { registerDocs } from './http/docs.js';
import { AppModule } from './app.module.js';
import { readSettings } from './config/settings.js';
import { DatabaseModule } from './database/database.module.js';

export async function createApp(settings = readSettings(process.env)) {
  const adapter = new FastifyAdapter({
    logger: true,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    logController: new LogController({ disableRequestLogging: true }),
  });
  adapter.getInstance().addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
  });
  adapter.getInstance().addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        route: request.routeOptions.url,
        status: reply.statusCode,
        duration_ms: Math.round(reply.elapsedTime),
      },
      'request completed',
    );
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    {
      module: AppModule,
      imports: [DatabaseModule.forRoot(settings.databaseUrl)],
    },
    adapter,
    { logger: new ConsoleLogger({ json: true }) },
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  registerDocs(app);
  return app;
}
