import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const template = readFileSync('.env.example', 'utf8');
const contents = template
  .replace('REPLACE_WITH_WEBHOOK_HEX', randomBytes(32).toString('hex'))
  .replace('REPLACE_WITH_JWT_HEX', randomBytes(32).toString('hex'))
  .replaceAll('REPLACE_WITH_RANDOM_HEX', randomBytes(24).toString('hex'));
try {
  writeFileSync('.env', contents, { flag: 'wx', mode: 0o600 });
  process.stdout.write('Created .env for local development.\n');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  process.stderr.write('Keeping the existing .env file.\n');
  process.exitCode = 1;
}
