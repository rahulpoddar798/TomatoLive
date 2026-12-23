import { createApp } from './app.js';
import { readSettings } from './config/settings.js';

async function bootstrap() {
  const settings = readSettings(process.env);
  const app = await createApp(settings);
  app.enableShutdownHooks();
  await app.listen(settings.port, '0.0.0.0');
  process.send?.('api-listening');
}

void bootstrap();
