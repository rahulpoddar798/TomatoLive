import { performance } from 'node:perf_hooks';

export interface Policy {
  readonly burst: number;
  readonly refillMs: number;
  readonly by: 'actor' | 'ip';
}

const actor = (burst: number, refillMs: number): Policy => ({
  burst,
  refillMs,
  by: 'actor',
});

// Keys use the registered route template. IDs and query strings never create policies.
export const policies: ReadonlyMap<string, Policy> = new Map<string, Policy>([
  ['POST /api/auth/login', { burst: 10, refillMs: 6000, by: 'ip' }],
  ['POST /api/eval/actors', { burst: 12, refillMs: 5000, by: 'ip' }],
  ['GET /api/auth/me', actor(30, 250)],
  ['GET /api/riders/:id', actor(30, 250)],
  ['POST /api/riders/:id/location', actor(30, 500)],
  ['GET /api/riders/:id/offers', actor(30, 100)],
  ['GET /api/riders/:id/route', actor(30, 100)],
  ['POST /api/riders/:id/offers/:offerId/accept', actor(30, 200)],
  ['POST /api/riders/:id/offers/:offerId/reject', actor(30, 200)],
  ['POST /api/orders', actor(60, 200)],
  ['GET /api/orders/:id', actor(60, 100)],
  ['POST /api/orders/:id/status', actor(120, 50)],
  ['GET /api/orders/:id/track', actor(30, 2000)],
  ['POST /api/support/ask', actor(20, 3000)],
  ['GET /api/admin/support/delays', actor(20, 1000)],
  ['GET /api/admin/metrics', actor(10, 1000)],
]);

export function operation(method: string, route: string | undefined) {
  return (method === 'HEAD' ? 'GET' : method) + ' ' + route;
}

interface Balance {
  fullAt: number;
  discardAt: number;
}
const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

export class RateLimits {
  private readonly buckets = new Map<Policy, Map<string, Balance>>();

  constructor(
    private readonly maxPerOperation = 16384,
    private readonly now = () => performance.now(),
  ) {}

  // Return 0 to admit or the minimum whole seconds to wait. A debit moves
  // the time at which the bucket will be full one refill interval ahead.
  take(policy: Policy, identity: string): number {
    const now = this.now();
    let entries = this.buckets.get(policy);
    if (!entries) {
      entries = new Map();
      this.buckets.set(policy, entries);
    }
    // Successful debits refresh insertion order. After a full burst's
    // refill time an idle entry is safe to discard, even if it was empty.
    for (const [key, entry] of entries) {
      if (entry.discardAt > now) break;
      entries.delete(key);
    }
    const current = entries.get(identity);
    if (!current && entries.size >= this.maxPerOperation) {
      const oldest = entries.values().next().value!;
      return seconds(oldest.discardAt - now);
    }
    const discardAt = now + policy.burst * policy.refillMs;
    const fullAt = Math.max(now, current?.fullAt ?? now) + policy.refillMs;
    if (fullAt > discardAt) return seconds(fullAt - discardAt);
    entries.delete(identity);
    entries.set(identity, { fullAt, discardAt });
    return 0;
  }
}
