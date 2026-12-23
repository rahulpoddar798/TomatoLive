import { operation, policies } from './limits.js';

const exempt = new Set([
  'GET /health/live',
  'GET /health/ready',
  'POST /api/payments/webhook',
]);
const tracking = 'GET /api/orders/:id/track';
const capacity = 256;

class Counters {
  private requests = 0;
  private clientErrors = 0;
  private serverErrors = 0;
  private limited = 0;
  private samples: number[] = [];

  record(status: number, ms: number) {
    this.samples[this.requests % capacity] = ms;
    this.requests++;
    if (status >= 500) this.serverErrors++;
    else if (status >= 400) this.clientErrors++;
    if (status === 429) this.limited++;
  }

  snapshot() {
    const sorted = [...this.samples].sort((a, b) => a - b);
    return {
      requests: this.requests,
      client_errors: this.clientErrors,
      server_errors: this.serverErrors,
      rate_limited: this.limited,
      samples: sorted.length,
      p95_ms: Number(sorted[Math.ceil(sorted.length * 0.95) - 1]!.toFixed(2)),
    };
  }
}

export class Metrics {
  private readonly routes = new Map<string, Counters>();
  private streams = 0;

  private record(key: string, status: number, ms: number) {
    let counters = this.routes.get(key);
    if (!counters) {
      counters = new Counters();
      this.routes.set(key, counters);
    }
    counters.record(status, ms);
  }

  completed(
    method: string,
    route: string | undefined,
    status: number,
    ms: number,
  ) {
    const key = operation(method, route);
    // A successful SSE request is recorded when headers are sent.
    if (key === tracking && status === 200) return;
    this.record(
      policies.has(key) || exempt.has(key) ? key : 'OTHER',
      status,
      ms,
    );
  }

  opened(ms: number) {
    this.record(tracking, 200, ms);
    this.streams++;
    return () => {
      this.streams--;
    };
  }

  snapshot() {
    return {
      active_streams: this.streams,
      http: Array.from(this.routes, ([operation, counters]) => ({
        operation,
        ...counters.snapshot(),
      })),
    };
  }
}
