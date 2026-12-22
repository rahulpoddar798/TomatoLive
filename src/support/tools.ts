import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../auth/tokens.js';
import { Database } from '../database/database.js';
import { Snapshots } from '../tracking/snapshot.js';

export type Tool = 'get_order_tracking' | 'get_delay_analysis';

// Only support vocabulary is allowed to leave the API. No raw free text or numbers.
const vocabulary = new Set(
  'where is my order food rider driver delivery courier location track tracking status when will it arrive arriving reach here eta estimated time how long much longer left until why what taking so still waiting wait delayed delays delay late overdue slow happened wrong has been picked up ready restaurant preparing on way the for not yet i have received can you tell me please running taking forever stuck behind schedule'.split(
    ' ',
  ),
);
export function sanitize(question: string) {
  return question
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[?!.,]+|[?!.,]+$/g, ''))
    .filter((w) => vocabulary.has(w))
    .join(' ');
}

@Injectable()
export class OrderTools {
  constructor(
    private readonly database: Database,
    private readonly snapshots: Snapshots,
  ) {}
  async bind(actor: Actor, id: string) {
    // Authorize before inference. Never hold a connection while waiting on Gemini.
    await this.snapshots.read(actor, id);
    return async (tool: Tool) =>
      this.database.db.transaction(
        async (tx) => {
          const state = await this.snapshots.read(actor, id, tx);
          const { status, assigned, eta_seconds, promised_at, observed_at } =
            state;
          const tracking = {
            status,
            assigned,
            eta_seconds,
            promised_at,
            observed_at,
            fresh: state.location !== null,
          };
          if (tool === 'get_order_tracking') return { tracking, history: null };
          const [history] = (
            await tx.execute<{
              payment: string;
              expired: boolean;
              stage_at: string | null;
            }>(sql`
 SELECT payment_status AS payment,
 EXISTS(SELECT 1 FROM dispatch_offers f WHERE f.order_id=o.id AND f.status='EXPIRED') AS expired,
 (SELECT max(e.created_at) FROM order_events e WHERE e.order_id=o.id AND e.kind='STATUS_CHANGED' AND e.status=o.status) AS stage_at
 FROM orders o WHERE o.id=${id} AND o.customer_id=${actor.id}`)
          ).rows;
          if (!history)
            throw new Error('Order missing from authorized snapshot');
          return { tracking, history };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
  }
}
export type Facts = Awaited<
  ReturnType<Awaited<ReturnType<OrderTools['bind']>>>
>;
