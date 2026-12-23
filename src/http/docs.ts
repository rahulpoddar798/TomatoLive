import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { policies } from '../operations/limits.js';

export function registerDocs(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Tomato Live API')
    .setDescription('Order dispatch and delivery tracking service')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    () => {
      const document = SwaggerModule.createDocument(app, config);
      for (const [key, policy] of policies) {
        const [verb, route] = key.split(' ');
        const path = route!.replace(/:(\w+)/g, '{$1}');
        const endpoint =
          document.paths[path]?.[verb === 'GET' ? 'get' : 'post'];
        if (!endpoint) continue; // Evaluation routes can be disabled.
        const scope = policy.by === 'ip' ? 'source IP' : 'authenticated actor';
        endpoint.responses['429'] = {
          description: `Per ${scope}, burst ${policy.burst}, one request restored every ${policy.refillMs} ms. Wait before retrying.`,
          headers: {
            'Retry-After': {
              description: 'Seconds until retry',
              schema: { type: 'integer', minimum: 1 },
            },
          },
          content: {
            'application/json': {
              example: {
                error: {
                  code: 'TOO_MANY_REQUESTS',
                  message: 'Too Many Requests',
                  request_id: '00ae7545-4ee4-4fb7-8869-4e5a339fb26c',
                },
              },
            },
          },
        };
      }
      return document;
    },
    {
      customSiteTitle: 'Tomato Live API',
    },
  );
}
