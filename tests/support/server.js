import process from 'node:process';
import { createApp } from '../../dist/app.js';
import { readSettings } from '../../dist/config/settings.js';

const settings = readSettings(process.env);
if (process.argv.includes('unavailable')) {
  settings.databaseUrl = 'postgresql://127.0.0.1:1/unavailable';
}
const app = await createApp(settings);
process.once('disconnect', async () => {
  await app.close();
});
await app.listen(0, '127.0.0.1');
process.send(await app.getUrl());
