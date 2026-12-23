import 'reflect-metadata';
import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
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
import { EvalModule } from './eval/eval.module.js';
import { readSettings } from './config/settings.js';
import { DatabaseModule } from './database/database.module.js';
import { Metrics } from './operations/metrics.js';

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
    metrics.completed(
      request.method,
      request.routeOptions.url,
      reply.statusCode,
      reply.elapsedTime,
    );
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
      imports: [
        DatabaseModule.forRoot(settings.databaseUrl),
        ...(process.env.ENABLE_EVAL === 'true' ? [EvalModule] : []),
      ],
    },
    adapter,
    { rawBody: true, logger: new ConsoleLogger({ json: true }) },
  );
  const metrics = app.get(Metrics);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      validationError: { target: false, value: false },
    }),
  );
  registerDocs(app);
  return app;
}
