export interface Settings {
  readonly port: number;
  readonly databaseUrl: string;
}

export function readSettings(env: NodeJS.ProcessEnv): Settings {
  const port = env.PORT ?? '3000';
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535');
  }

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl || !URL.canParse(databaseUrl)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL');
  }
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) {
    throw new Error('DATABASE_URL must specify a PostgreSQL host');
  }

  return { port: Number(port), databaseUrl };
}
