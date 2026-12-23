import { fork, type ChildProcess } from 'node:child_process';

// Render Free has one web container. Keep dispatch out of the HTTP process.
export function supervise(host = process, launch = fork) {
  const env = host.env;
  const children = new Set<ChildProcess>();
  let stopping = false;
  const startup = setTimeout(() => stop('startup timeout'), 120000);
  startup.unref();

  function stop(failure?: string) {
    if (stopping) return;
    stopping = true;
    clearTimeout(startup);
    if (failure) {
      console.error('Render startup or runtime failure:', failure);
      host.exitCode = 1;
    }
    for (const child of children) child.kill('SIGTERM');
    setTimeout(() => {
      if (children.size) {
        console.error('Render shutdown deadline exceeded');
        host.exitCode = 1;
      }
      for (const child of children) child.kill('SIGKILL');
    }, 20000).unref();
  }
  host.on('SIGTERM', () => stop());
  host.on('SIGINT', () => stop());

  function start(
    path: string,
    vars: NodeJS.ProcessEnv,
    migrated?: () => void,
    args: string[] = [],
  ) {
    try {
      const child = launch(new URL(path, import.meta.url), args, {
        env: vars,
        execArgv: [],
        // A failed migration can print SQL or connection details.
        stdio: migrated ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'inherit',
      });
      children.add(child);
      child.on('error', () => stop(path));
      child.once('exit', (code) => {
        children.delete(child);
        if (stopping) return;
        if (migrated && code === 0) migrated();
        else stop(path);
      });
      return child;
    } catch {
      stop(path);
    }
  }

  const db = { DATABASE_URL: env.DATABASE_URL, NODE_ENV: env.NODE_ENV };
  start('./database/migrate.js', db, () => {
    const worker = start(
      './dispatch/worker.js',
      {
        ...db,
        DISPATCH_RADIUS_METERS: env.DISPATCH_RADIUS_METERS,
        ENABLE_SURGE: env.ENABLE_SURGE,
        SURGE_MIN_WAITING: env.SURGE_MIN_WAITING,
        SURGE_RADIUS_METERS: env.SURGE_RADIUS_METERS,
        SURGE_RETRY_CAP_SECONDS: env.SURGE_RETRY_CAP_SECONDS,
      },
      undefined,
      ['--wait-for-api'],
    );
    worker?.once('message', (message) => {
      if (stopping) return;
      if (message !== 'dispatch-ready') return stop('worker readiness');
      const api = start('./main.js', env);
      api?.once('message', (ready) => {
        if (stopping) return;
        if (ready !== 'api-listening') return stop('API readiness');
        clearTimeout(startup);
        worker.send('api-listening');
      });
    });
  });
}

if (import.meta.main) supervise();
