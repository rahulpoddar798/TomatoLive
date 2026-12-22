import type { delayReason } from '../database/schema.js';
import type { Facts } from './tools.js';
export type Reason = (typeof delayReason.enumValues)[number];

export function analyze({ tracking: t, history: h }: Facts) {
  const terminal = t.status === 'CANCELLED' || t.status === 'DELIVERED';
  const late = terminal
    ? false
    : t.promised_at === null
      ? null
      : Date.parse(t.observed_at) > Date.parse(t.promised_at);
  const evidence = {
    status: t.status,
    observed_at: t.observed_at,
    promised_at: t.promised_at,
    late,
    assigned: t.assigned,
    location_fresh: t.assigned ? t.fresh : null,
    stage_at: h?.stage_at ?? null,
    offer_expired: h?.expired ?? false,
    payment: h?.payment ?? null,
  };
  function classify(): Reason {
    if (terminal) return 'NO_DELAY';
    if (t.status === 'PLACED' && h?.payment === 'PENDING')
      return 'PAYMENT_PENDING';
    if (late === null) return 'UNKNOWN';
    if (!late) return 'NO_DELAY';
    if (!h?.stage_at) return 'UNKNOWN';
    if (t.status === 'ACCEPTED') return 'RESTAURANT_PREPARATION_DELAY';
    if (t.status === 'READY' && !t.assigned)
      return h.expired ? 'OFFER_TIMEOUT' : 'RIDER_UNAVAILABLE';
    if (t.assigned && t.status === 'READY') return 'PICKUP_DELAY';
    if (t.assigned && t.status === 'PICKED_UP') return 'DELIVERY_DELAY';
    return 'UNKNOWN';
  }
  // Stale GPS is evidence about visibility only. It cannot establish the cause of a delay.
  return { reason: classify(), evidence };
}
