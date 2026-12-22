import { Injectable } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { delayClassifications as records } from '../database/schema.js';
import type { Actor } from '../auth/tokens.js';
import { Gemini } from './gemini.js';
import { OrderTools, type Facts, type Tool, sanitize } from './tools.js';
import { analyze, type Reason } from './delay.js';

const explanations: Partial<Record<Reason, string>> = {
  PAYMENT_PENDING: 'Payment confirmation is pending.',
  RESTAURANT_PREPARATION_DELAY:
    'The restaurant has not marked the order ready.',
  RIDER_UNAVAILABLE: 'No rider has accepted the order yet.',
  OFFER_TIMEOUT: 'At least one rider offer expired without acceptance.',
  PICKUP_DELAY: 'The assigned rider has not recorded pickup yet.',
  DELIVERY_DELAY: 'Delivery is still in progress after pickup.',
  UNKNOWN: 'There is not enough evidence to determine the reason.',
};

function answer(
  t: Facts['tracking'],
  delay: ReturnType<typeof analyze> | null,
) {
  const status: Record<string, string> = {
    PLACED: 'Your order has been placed.',
    ACCEPTED: 'The restaurant accepted your order.',
    READY: t.assigned
      ? 'Your order is ready and a rider is assigned.'
      : 'Your order is ready and awaiting a rider.',
    PICKED_UP:
      'The rider has picked up your order and delivery is in progress.',
    DELIVERED: 'Your order has been delivered.',
    CANCELLED: 'Your order was cancelled.',
  };
  const parts = [status[t.status]];
  if (delay) {
    if (delay.evidence.late)
      parts.push('The promised delivery time has passed.');
    else if (delay.evidence.late === null)
      parts.push('There is no confirmed delivery time to compare yet.');
    else if (!['DELIVERED', 'CANCELLED'].includes(t.status))
      parts.push('The promised delivery time has not passed.');
    const explanation = explanations[delay.reason];
    if (explanation) parts.push(explanation);
  }
  if (t.assigned && !t.fresh)
    parts.push('A recent rider location is unavailable.');
  if (t.eta_seconds !== null && t.eta_seconds > 0) {
    const minutes = Math.ceil(t.eta_seconds / 60);
    parts.push(
      'Estimated arrival in about ' +
        minutes +
        (minutes === 1 ? ' minute.' : ' minutes.'),
    );
  }
  return parts.join(' ');
}

@Injectable()
export class SupportService {
  constructor(
    private readonly tools: OrderTools,
    private readonly gemini: Gemini,
    private readonly database: Database,
  ) {}
  async assessments() {
    const assessments = await this.database.db
      .select({
        order_id: records.orderId,
        reason: records.reason,
        evidence: records.evidence,
        classified_at: records.classifiedAt,
      })
      .from(records)
      .orderBy(desc(records.classifiedAt), desc(records.id))
      .limit(50);
    return { assessments };
  }
  async ask(actor: Actor, id: string, question: string) {
    const execute = await this.tools.bind(actor, id);
    const input = sanitize(question);
    const delayQuestion =
      /\b(why|late|delayed|delays?|overdue|slow|stuck|forever|behind|taking|still waiting)\b/.test(
        input,
      );
    const trackingQuestion =
      /\b(where|track|tracking|location|status|eta|when)\b/.test(input);
    const expected: Tool = delayQuestion
      ? 'get_delay_analysis'
      : 'get_order_tracking';
    const selection = await this.gemini.choose(question).catch(() => null);
    // Reject a model decision that contradicts an unambiguous request.
    const chosen =
      (delayQuestion || trackingQuestion) && selection !== expected
        ? null
        : selection;
    const tool = chosen ?? expected;
    const facts = await execute(tool);
    const delay = tool === 'get_delay_analysis' ? analyze(facts) : null;
    if (delay)
      await this.database.db.insert(records).values({ orderId: id, ...delay });
    const t = facts.tracking;
    return {
      answer: answer(t, delay),
      status: t.status,
      eta_seconds: t.eta_seconds,
      delay_reason: delay?.reason ?? null,
      grounded: true,
      source: chosen ? 'gemini' : 'fallback',
    };
  }
}
