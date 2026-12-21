import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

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
    () => SwaggerModule.createDocument(app, config),
    {
      customSiteTitle: 'Tomato Live API',
    },
  );
}
