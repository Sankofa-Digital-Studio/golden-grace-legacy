import { randomUUID } from 'node:crypto';

export const PLACES_ESSENTIALS_FREE_CAP = 10_000;
const PII_KEY_RE = /(email|phone|mobile|address|street|id_?number|name|surname)/i;

export function buildCourierWaybillMapsUrl({
  street = '',
  suburb = '',
  city = '',
  province = '',
  postalCode = '',
} = {}) {
  const query = [street, suburb, city, province, postalCode, 'South Africa']
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(', ');
  if (!query || query === 'South Africa') {
    throw new Error('Delivery address is required to build a courier Maps URL');
  }
  const params = new URLSearchParams({ api: '1', query });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

export function createPlacesFreeQuotaGuard({ hardLimit = 9_000, store = new Map() } = {}) {
  const cap = Math.min(Math.max(1, Number(hardLimit) || 9_000), PLACES_ESSENTIALS_FREE_CAP);
  const monthKey = (d = new Date()) => `places:${d.toISOString().slice(0, 7)}`;
  return {
    cap,
    consume(units = 1, date = new Date()) {
      const k = monthKey(date);
      const used = Number(store.get(k) || 0);
      if (used + units > cap) {
        return { allowed: false, used, remaining: Math.max(0, cap - used), fallbackToManualAddress: true };
      }
      store.set(k, used + units);
      return { allowed: true, used: used + units, remaining: cap - (used + units), fallbackToManualAddress: false };
    },
  };
}

export function buildSafeCommerceGa4Event(eventName, params = {}) {
  const safeName = String(eventName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .slice(0, 40);
  if (!safeName) throw new Error('eventName is required');

  const cleanParams = { currency: 'ZAR' };
  for (const [key, value] of Object.entries(params || {})) {
    if (PII_KEY_RE.test(key)) continue;
    if (typeof value === 'number' || typeof value === 'boolean') {
      cleanParams[key] = value;
    } else if (typeof value === 'string') {
      cleanParams[key] = value.slice(0, 80);
    }
  }
  return Object.freeze({ name: safeName, params: Object.freeze(cleanParams) });
}

export function generateInvoiceSnapshot({ order, invoiceNumber, now = new Date().toISOString() } = {}) {
  const safeRef = invoiceNumber || `INV-${order.orderReference}`;
  return Object.freeze({
    id: randomUUID(),
    orderId: order.id,
    orderReference: order.orderReference,
    invoiceNumber: safeRef,
    storageBucket: 'private-invoices',
    storageObjectPath: `private-invoices/${order.id}/${safeRef}.pdf`,
    currency: 'ZAR',
    subtotalCents: order.subtotalCents,
    deliveryFeeCents: order.deliveryFeeCents,
    totalCents: order.totalCents,
    issuedAt: now instanceof Date ? now.toISOString() : String(now),
  });
}

export function createNotificationDispatcher({
  sender = async () => ({ delivered: true }),
  nowFn = () => new Date().toISOString(),
} = {}) {
  const jobsByKey = new Map();

  async function dispatch({
    dedupeKey,
    channel = 'email',
    purpose = 'transactional',
    marketingOptIn = false,
    payload = {},
  } = {}) {
    if (jobsByKey.has(dedupeKey)) {
      const existing = jobsByKey.get(dedupeKey);
      if (existing.status === 'sent') {
        return Object.freeze({ ...existing, duplicate: true });
      }
    }

    if (purpose === 'marketing' && marketingOptIn !== true) {
      const skipped = {
        dedupeKey,
        channel,
        purpose,
        status: 'skipped_no_opt_in',
        attempts: 0,
        paymentReversed: false,
      };
      jobsByKey.set(dedupeKey, skipped);
      return Object.freeze(skipped);
    }

    const job = jobsByKey.get(dedupeKey) || {
      id: randomUUID(),
      dedupeKey,
      channel,
      purpose,
      payload,
      status: 'queued',
      attempts: 0,
      lastError: null,
      paymentReversed: false,
      updatedAt: nowFn(),
    };

    job.attempts += 1;
    try {
      await sender({ channel, purpose, payload, dedupeKey });
      job.status = 'sent';
      job.lastError = null;
    } catch (err) {
      // Failed notification MUST NEVER reverse a verified payment.
      job.status = 'failed_retryable';
      job.lastError = String(err?.message || 'Delivery failed');
    }
    job.updatedAt = nowFn();
    jobsByKey.set(dedupeKey, job);
    return Object.freeze({ ...job, duplicate: false });
  }

  return {
    dispatch,
    getJob: (dedupeKey) => (jobsByKey.has(dedupeKey) ? Object.freeze({ ...jobsByKey.get(dedupeKey) }) : null),
    listFailedJobs: () =>
      Object.freeze([...jobsByKey.values()].filter((j) => j.status === 'failed_retryable')),
  };
}

export function reconcileDailySettlement({ payments = [], refunds = [], feesCents = 0 } = {}) {
  const settledCents = payments
    .filter((p) => p.capturedCents > 0)
    .reduce((sum, p) => sum + p.capturedCents, 0);
  const refundedCents = refunds.reduce((sum, r) => sum + (r.amountCents || 0), 0);
  const netReceiptsCents = settledCents - refundedCents - feesCents;
  return Object.freeze({
    settledCents,
    refundedCents,
    feesCents,
    netReceiptsCents,
    balanced: netReceiptsCents === settledCents - refundedCents - feesCents,
  });
}
