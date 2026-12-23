import { settings } from '../tracking/eta.js';

export function batchSettings(env: NodeJS.ProcessEnv) {
  const enabled = env.ENABLE_BATCHING ?? 'false';
  if (enabled !== 'true' && enabled !== 'false')
    throw new Error('ENABLE_BATCHING must be true or false');
  const raw = env.BATCH_MAX_DETOUR_SECONDS ?? '300';
  if (!/^\d+$/.test(raw) || Number(raw) > 3600)
    throw new Error(
      'BATCH_MAX_DETOUR_SECONDS must be an integer from 0 to 3600',
    );
  const { secondsPerMeter, handoff } = settings(env);
  return {
    enabled: enabled === 'true',
    maxExtra: Number(raw),
    secondsPerMeter,
    handoff,
  };
}

export type BatchSettings = ReturnType<typeof batchSettings>;
interface Drop {
  id: string;
  meters: number;
}

// Both orders share the approach and pickup. Only the second delivery
// incurs extra travel and a preceding handoff. Round added time up.
export function plan(config: BatchSettings, a: Drop, b: Drop, between: number) {
  if (!config.enabled || a.id === b.id) return null;
  const choices = [
    { first: a, second: b },
    { first: b, second: a },
  ]
    .map(({ first, second }) => {
      const meters = first.meters + between;
      const extra =
        config.handoff +
        Math.ceil(Math.max(0, meters - second.meters) * config.secondsPerMeter);
      return { first: first.id, second: second.id, meters, extra };
    })
    .filter((route) => route.extra <= config.maxExtra);
  choices.sort((x, y) => x.meters - y.meters || x.first.localeCompare(y.first));
  return choices[0] ?? null;
}
