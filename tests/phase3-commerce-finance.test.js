import test from 'node:test';
import assert from 'node:assert/strict';

import { PRODUCTS } from '../src/data/catalog.js';
import { createStockLedger } from '../api/_lib/stock-ledger.js';
import {
  createPaystackAdapter,
  signPaystackWebhookPayload,
  verifyPaystackWebhookSignature,
} from '../api/_lib/paystack-adapter.js';
import { createCommerceService } from '../api/_lib/commerce-service.js';
import { createQuotesHandler } from '../api/v1/quotes.js';
import { createOrdersHandler } from '../api/v1/orders.js';
import { createOrdersPaymentHandler } from '../api/v1/orders-payment.js';
import { createPaymentWebhookHandler } from '../api/v1/webhooks/payments.js';
import { createStaffOrderEventsHandler } from '../api/v1/staff-order-events.js';

const WEBHOOK_SECRET = 'sk_test_phase3_webhook_signing_key';

const VALID_DELIVERY = {
  name: 'Thabo Mokoena',
  email: 'thabo.test@example.com',
  mobile: '0821234567',
  street: '14 Honeybee Close',
  suburb: 'Virginia Central',
  town: 'Virginia',
  province: 'Free State',
  postalCode: '9430',
  unit: 'Unit 2',
  instructions: 'Ring bell',
};

const FINANCE_USER = {
  id: 'staff-finance-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['finance_officer'],
  overrides: [],
};

const DISPATCH_USER = {
  id: 'staff-dispatch-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['dispatch_officer'],
  overrides: [],
};

const OPS_USER = {
  id: 'staff-ops-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['operations_manager'],
  overrides: [],
};

const SALES_USER = {
  id: 'staff-sales-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['sales_consultant'],
  overrides: [],
};

function createTestCatalog() {
  return [
    {
      id: 'pure-honey-500g',
      category: 'The Jars',
      title: 'Pure Honey 500g',
      price: 130,
      sizes: ['500g'],
      batchNumber: '2026/FS-PH500',
      remainingJars: 10,
    },
    {
      id: 'edge-499-99',
      category: 'The Jars',
      title: 'Boundary Pack 499.99',
      price: 499.99,
      sizes: ['Set'],
      batchNumber: '2026/EDGE-1',
      remainingJars: 5,
    },
    {
      id: 'edge-500-00',
      category: 'The Jars',
      title: 'Boundary Pack 500.00',
      price: 500,
      sizes: ['Set'],
      batchNumber: '2026/EDGE-2',
      remainingJars: 5,
    },
    {
      id: 'edge-500-01',
      category: 'The Jars',
      title: 'Boundary Pack 500.01',
      price: 500.01,
      sizes: ['Set'],
      batchNumber: '2026/EDGE-3',
      remainingJars: 5,
    },
    {
      id: 'bee-service-swarm',
      category: 'Bee Services',
      title: 'Swarm Relocation',
      price: 600,
      sizes: ['Callout'],
    },
  ];
}

function createServiceHarness(opts = {}) {
  let currentNow = opts.now || '2026-12-25T10:00:00.000Z';
  const service = createCommerceService({
    catalog: opts.catalog || createTestCatalog(),
    stockLedger: opts.stockLedger || null,
    paystackAdapter: opts.paystackAdapter || null,
    webhookSecret: WEBHOOK_SECRET,
    nowFn: () => currentNow,
  });
  return {
    service,
    setNow: (iso) => {
      currentNow = iso;
    },
  };
}

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('T01 pricing boundaries, empty bag, service rejection, and price/stock change review', () => {
  const { service } = createServiceHarness();

  // R499.99 -> +R75 = R574.99
  const q499 = service.createQuote({ lines: [{ sku: 'edge-499-99', quantity: 1 }] });
  assert.equal(q499.subtotalCents, 49999);
  assert.equal(q499.deliveryFeeCents, 7500);
  assert.equal(q499.totalCents, 57499);

  // R500.00 -> R0 shipping = R500.00
  const q500 = service.createQuote({ lines: [{ sku: 'edge-500-00', quantity: 1 }] });
  assert.equal(q500.subtotalCents, 50000);
  assert.equal(q500.deliveryFeeCents, 0);
  assert.equal(q500.totalCents, 50000);

  // R500.01 -> R0 shipping = R500.01
  const q50001 = service.createQuote({ lines: [{ sku: 'edge-500-01', quantity: 1 }] });
  assert.equal(q50001.totalCents, 50001);
  assert.equal(q50001.deliveryFeeCents, 0);

  // 4 x R130 = R520 free courier; 3 x R130 = R390 + R75 = R465
  const q4 = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 4 }] });
  assert.equal(q4.totalCents, 52000);
  assert.equal(q4.deliveryFeeCents, 0);

  const q3 = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 3 }] });
  assert.equal(q3.totalCents, 46500);
  assert.equal(q3.deliveryFeeCents, 7500);

  // Price drift & insufficient stock flagged for buyer review
  const qChanged = service.createQuote({
    lines: [{ sku: 'pure-honey-500g', quantity: 12 }],
    clientExpectedUnitPrices: { 'pure-honey-500g': 11000 },
  });
  assert.equal(qChanged.requiresReview, true);
  assert.equal(qChanged.changedLines.length, 2);

  // Rejections
  assert.throws(() => service.createQuote({ lines: [] }), (e) => e.code === 'EMPTY_BASKET');
  assert.throws(
    () => service.createQuote({ lines: [{ sku: '', quantity: 1 }] }),
    (e) => e.code === 'UNKNOWN_SKU'
  );
  assert.throws(
    () => service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 0 }] }),
    (e) => e.code === 'INVALID_QUANTITY'
  );
  assert.throws(
    () => service.createQuote({ lines: [{ sku: 'missing-sku', quantity: 1 }] }),
    (e) => e.code === 'UNKNOWN_SKU'
  );
  assert.throws(
    () => service.createQuote({ lines: [{ sku: 'bee-service-swarm', quantity: 1 }] }),
    (e) => e.code === 'ENQUIRY_ONLY_ITEM'
  );
});

test('R205 order flow on BOTH online Paystack and WhatsApp routes (private street omitted)', async () => {
  const { service } = createServiceHarness();

  // Route 1: WhatsApp assisted route (R130 + R75 = R205)
  const qWa = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  assert.equal(qWa.totalCents, 20500);

  const waCreated = await service.createOrder({
    quoteId: qWa.id,
    checkoutKey: 'checkout-wa-r205-1',
    delivery: VALID_DELIVERY,
    route: 'whatsapp',
  });
  assert.equal(waCreated.order.totalCents, 20500);
  assert.equal(waCreated.whatsappDraft.paymentProven, false);
  assert.ok(waCreated.whatsappDraft.message.includes(waCreated.order.orderReference));
  assert.ok(waCreated.whatsappDraft.message.includes('R205'));
  assert.ok(waCreated.whatsappDraft.message.includes('Virginia Central'));
  // Private street MUST NOT leak into WhatsApp draft
  assert.equal(waCreated.whatsappDraft.message.includes('14 Honeybee Close'), false);

  // Idempotent replay returns same order without double reserving
  const waReplay = await service.createOrder({
    quoteId: qWa.id,
    checkoutKey: 'checkout-wa-r205-1',
    delivery: VALID_DELIVERY,
    route: 'whatsapp',
  });
  assert.equal(waReplay.idempotentReplay, true);
  assert.equal(waReplay.order.id, waCreated.order.id);
  assert.equal(service.ledger.getAvailableUnits('pure-honey-500g'), 9);

  // Route 2: Online Paystack route (R130 + R75 = R205)
  const qOnline = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  const deliveryInput = { ...VALID_DELIVERY };
  const onlineCreated = await service.createOrder({
    quoteId: qOnline.id,
    checkoutKey: 'checkout-online-r205-1',
    delivery: deliveryInput,
    route: 'online',
    userId: 'buyer-1',
  });

  // Mutating input address after order must never mutate frozen snapshot
  deliveryInput.street = '99 Mutated Street';
  assert.equal(service.getOrder(onlineCreated.order.id).addressSnapshot.street, '14 Honeybee Close');

  // Cross-account access blocked; same buyer reuses open attempt
  await assert.rejects(
    () => service.createPaymentAttempt({ orderId: onlineCreated.order.id, actorUserId: 'buyer-2' }),
    (e) => e.code === 'FORBIDDEN_CROSS_ACCOUNT_ACCESS'
  );
  const attempt1 = await service.createPaymentAttempt({
    orderId: onlineCreated.order.id,
    actorUserId: 'buyer-1',
  });
  const attempt2 = await service.createPaymentAttempt({
    orderId: onlineCreated.order.id,
    actorUserId: 'buyer-1',
  });
  assert.equal(attempt1.reused, false);
  assert.equal(attempt2.reused, true);
  assert.equal(attempt1.payment.reference, attempt2.payment.reference);

  // Invalid webhook signature rejected
  const successPayload = JSON.stringify({
    id: 'evt-ok-1',
    event: 'charge.success',
    data: {
      reference: attempt1.payment.reference,
      amount: 20500,
      currency: 'ZAR',
    },
  });
  await assert.rejects(
    () => service.processPaymentWebhook({ rawBody: successPayload, signature: 'bad-sig' }),
    (e) => e.code === 'INVALID_WEBHOOK_SIGNATURE'
  );

  // Valid HMAC-SHA512 webhook captures payment once & queues exactly 1 receipt
  const sig = signPaystackWebhookPayload(successPayload, WEBHOOK_SECRET);
  const hook1 = await service.processPaymentWebhook({ rawBody: successPayload, signature: sig });
  assert.equal(hook1.processed, true);
  assert.equal(hook1.orderStatus, 'paid');
  assert.equal(hook1.receiptQueued, true);

  // Duplicate webhook delivery ignored
  const hookDup = await service.processPaymentWebhook({ rawBody: successPayload, signature: sig });
  assert.equal(hookDup.duplicate, true);
  assert.equal(service.getNotifications().length, 1);

  // Cannot start another payment once paid
  await assert.rejects(
    () => service.createPaymentAttempt({ orderId: onlineCreated.order.id, actorUserId: 'buyer-1' }),
    (e) => e.code === 'ORDER_NOT_PAYABLE'
  );
});

test('T03 webhook exceptions: failed payment recovery, amount mismatch, and late payment after expiry', async () => {
  const { service, setNow } = createServiceHarness({ now: '2026-12-25T10:00:00.000Z' });

  // Failed payment preserves order as pending_payment
  const q1 = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  const o1 = await service.createOrder({
    quoteId: q1.id,
    checkoutKey: 'checkout-fail-recover',
    delivery: VALID_DELIVERY,
  });
  const p1 = await service.createPaymentAttempt({ orderId: o1.order.id });

  const failBody = JSON.stringify({
    id: 'evt-fail-1',
    event: 'charge.failed',
    data: { reference: p1.payment.reference, amount: 20500, currency: 'ZAR' },
  });
  const failRes = await service.processPaymentWebhook({
    rawBody: failBody,
    signature: signPaystackWebhookPayload(failBody, WEBHOOK_SECRET),
  });
  assert.equal(failRes.orderStatus, 'pending_payment');

  // Retry succeeds with a fresh attempt, then test mismatched amount first
  const p1Retry = await service.createPaymentAttempt({ orderId: o1.order.id });
  assert.notEqual(p1Retry.payment.reference, p1.payment.reference);

  const mismatchBody = JSON.stringify({
    id: 'evt-mismatch-1',
    event: 'charge.success',
    data: { reference: p1Retry.payment.reference, amount: 10000, currency: 'ZAR' },
  });
  const mismatchRes = await service.processPaymentWebhook({
    rawBody: mismatchBody,
    signature: signPaystackWebhookPayload(mismatchBody, WEBHOOK_SECRET),
  });
  assert.equal(mismatchRes.status, 'review_required');
  assert.equal(mismatchRes.reason, 'PAYMENT_AMOUNT_MISMATCH');
  assert.equal(service.getOrder(o1.order.id).status, 'pending_payment');

  // Late payment after 15-minute hold expiry routes to review_required
  setNow('2026-12-25T10:20:00.000Z');
  const lateBody = JSON.stringify({
    id: 'evt-late-1',
    event: 'charge.success',
    data: { reference: p1Retry.payment.reference, amount: 20500, currency: 'ZAR' },
  });
  const lateRes = await service.processPaymentWebhook({
    rawBody: lateBody,
    signature: signPaystackWebhookPayload(lateBody, WEBHOOK_SECRET),
  });
  assert.equal(lateRes.status, 'review_required');
  assert.equal(lateRes.reason, 'LATE_PAYMENT_AFTER_EXPIRY');

  // Expired quote & reservation errors
  await assert.rejects(
    () => service.createOrder({ quoteId: q1.id, checkoutKey: 'checkout-expired-q', delivery: VALID_DELIVERY }),
    (e) => e.code === 'QUOTE_EXPIRED'
  );
  await assert.rejects(
    () => service.createPaymentAttempt({ orderId: o1.order.id }),
    (e) => e.code === 'RESERVATION_EXPIRED'
  );

  // Unmatched webhook reference & ignored event type
  const unmatchedBody = JSON.stringify({
    id: 'evt-unmatched',
    event: 'charge.success',
    data: { reference: 'NO-SUCH-REF', amount: 100, currency: 'ZAR' },
  });
  const unmatchedRes = await service.processPaymentWebhook({
    rawBody: unmatchedBody,
    signature: signPaystackWebhookPayload(unmatchedBody, WEBHOOK_SECRET),
  });
  assert.equal(unmatchedRes.status, 'unmatched_reference');

  const ignoredBody = JSON.stringify({
    id: 'evt-ignored',
    event: 'transfer.success',
    data: { reference: p1Retry.payment.reference },
  });
  const ignoredRes = await service.processPaymentWebhook({
    rawBody: ignoredBody,
    signature: signPaystackWebhookPayload(ignoredBody, WEBHOOK_SECRET),
  });
  assert.equal(ignoredRes.status, 'ignored_event_type');
});

test('Staff verification, unpaid dispatch block, RBAC limits, refunds, quarantine & cancel', async () => {
  const { service } = createServiceHarness();

  const q = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  const created = await service.createOrder({
    quoteId: q.id,
    checkoutKey: 'checkout-staff-flow',
    delivery: VALID_DELIVERY,
    route: 'whatsapp',
  });
  const orderId = created.order.id;

  // Unpaid order MUST NOT dispatch
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: DISPATCH_USER,
        eventType: 'dispatch',
        expectedVersion: 1,
        payload: { courierName: 'The Courier Guy', trackingNumber: 'TCG-1' },
      }),
    (e) => e.code === 'UNPAID_ORDER_DISPATCH_BLOCKED'
  );

  // Sales consultant cannot mark funds received
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: SALES_USER,
        eventType: 'confirm_assisted_payment',
        expectedVersion: 1,
        payload: { bankReference: 'FNB-1', settledAmountCents: 20500 },
      }),
    (e) => e.code === 'PERMISSION_DENIED'
  );

  // Screenshot alone rejected
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: FINANCE_USER,
        eventType: 'confirm_assisted_payment',
        expectedVersion: 1,
        payload: { screenshotOnly: true },
      }),
    (e) => e.code === 'SCREENSHOT_ONLY_INSUFFICIENT'
  );

  // Missing bank ref / wrong amount rejected
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: FINANCE_USER,
        eventType: 'confirm_assisted_payment',
        expectedVersion: 1,
        payload: { settledAmountCents: 20500 },
      }),
    (e) => e.code === 'BANK_REFERENCE_REQUIRED'
  );
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: FINANCE_USER,
        eventType: 'confirm_assisted_payment',
        expectedVersion: 1,
        payload: { bankReference: 'FNB-BAD', settledAmountCents: 10000 },
      }),
    (e) => e.code === 'SETTLEMENT_AMOUNT_MISMATCH'
  );

  // Finance verifies settled EFT funds
  const paidRes = await service.applyStaffOrderEvent({
    orderId,
    staffUser: FINANCE_USER,
    eventType: 'confirm_assisted_payment',
    expectedVersion: 1,
    payload: { bankReference: 'FNB-SETTLED-001', settledAmountCents: 20500 },
  });
  assert.equal(paidRes.order.status, 'paid');
  assert.equal(paidRes.order.version, 2);

  // Stale version rejected
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: DISPATCH_USER,
        eventType: 'dispatch',
        expectedVersion: 1,
        payload: { courierName: 'TCG', trackingNumber: 'TCG-2' },
      }),
    (e) => e.code === 'STALE_ORDER_VERSION'
  );

  // Finance cannot dispatch; Ops cannot approve refunds
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: FINANCE_USER,
        eventType: 'dispatch',
        expectedVersion: 2,
        payload: { courierName: 'TCG', trackingNumber: 'TCG-2' },
      }),
    (e) => e.code === 'PERMISSION_DENIED'
  );
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: OPS_USER,
        eventType: 'refund',
        expectedVersion: 2,
        payload: { amountCents: 5000, reason: 'Damaged lid' },
      }),
    (e) => e.code === 'PERMISSION_DENIED'
  );

  // Dispatch succeeds and decrements physical stock once
  const dispatched = await service.applyStaffOrderEvent({
    orderId,
    staffUser: DISPATCH_USER,
    eventType: 'dispatch',
    expectedVersion: 2,
    payload: { courierName: 'The Courier Guy', trackingNumber: 'TCG-9901' },
  });
  assert.equal(dispatched.order.status, 'dispatched');
  assert.equal(dispatched.shipment.lines[0].batchCode, '2026/FS-PH500');
  assert.equal(service.ledger.getItemSnapshot('pure-honey-500g').onHandUnits, 9);

  // Partial refund with returned food quarantined, over-refund blocked, remaining refund closes order
  const r1 = await service.applyStaffOrderEvent({
    orderId,
    staffUser: FINANCE_USER,
    eventType: 'refund',
    expectedVersion: 3,
    payload: { amountCents: 5500, reason: 'Damaged seal', returnedFood: true },
  });
  assert.equal(r1.refund.disposition, 'quarantined');

  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId,
        staffUser: FINANCE_USER,
        eventType: 'refund',
        expectedVersion: 3,
        payload: { amountCents: 16000, reason: 'Too large' },
      }),
    (e) => e.code === 'REFUND_EXCEEDS_CAPTURED_AMOUNT'
  );

  const r2 = await service.applyStaffOrderEvent({
    orderId,
    staffUser: FINANCE_USER,
    eventType: 'refund',
    expectedVersion: 3,
    payload: { amountCents: 15000, reason: 'Balance refunded' },
  });
  assert.equal(r2.order.status, 'refunded');

  // Cancel pending order releases held stock back to available
  const qCancel = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 2 }] });
  const oCancel = await service.createOrder({
    quoteId: qCancel.id,
    checkoutKey: 'checkout-cancel-1',
    delivery: VALID_DELIVERY,
  });
  assert.equal(service.ledger.getAvailableUnits('pure-honey-500g'), 7);
  await service.applyStaffOrderEvent({
    orderId: oCancel.order.id,
    staffUser: OPS_USER,
    eventType: 'cancel',
    expectedVersion: 1,
    payload: { reason: 'Customer withdrew' },
  });
  assert.equal(service.ledger.getAvailableUnits('pure-honey-500g'), 9);

  // Unsupported event type rejected
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oCancel.order.id,
        staffUser: OPS_USER,
        eventType: 'unknown_event',
        expectedVersion: 2,
      }),
    (e) => e.code === 'INVALID_EVENT_TYPE'
  );

  assert.ok(service.getAuditEvents().length >= 6);
});

test('HTTP route handlers enforce methods, JSON errors, route param extraction, and Paystack adapter', async () => {
  const { service } = createServiceHarness();
  const quotesHandler = createQuotesHandler(service);
  const ordersHandler = createOrdersHandler(service);
  const paymentHandler = createOrdersPaymentHandler(service);
  const webhookHandler = createPaymentWebhookHandler(service, () => WEBHOOK_SECRET);
  const staffHandler = createStaffOrderEventsHandler(service);

  // 405 Method Not Allowed
  const res405 = createMockRes();
  await quotesHandler({ method: 'GET' }, res405);
  assert.equal(res405.statusCode, 405);
  assert.equal(res405.body.code, 'METHOD_NOT_ALLOWED');

  // Malformed JSON body -> 400
  const resBadJson = createMockRes();
  await quotesHandler({ method: 'POST', body: '{bad-json' }, resBadJson);
  assert.equal(resBadJson.statusCode, 400);
  assert.equal(resBadJson.body.code, 'INVALID_JSON_BODY');

  // Quote -> Order -> Payment -> Webhook -> Dispatch via HTTP handlers
  const qRes = createMockRes();
  await quotesHandler(
    { method: 'POST', body: { lines: [{ sku: 'pure-honey-500g', quantity: 1 }] } },
    qRes
  );
  assert.equal(qRes.statusCode, 201);
  assert.equal(qRes.body.quote.totalCents, 20500);

  const oRes = createMockRes();
  await ordersHandler(
    {
      method: 'POST',
      headers: { 'idempotency-key': 'http-checkout-key-1' },
      body: { quoteId: qRes.body.quote.id, delivery: VALID_DELIVERY, route: 'online' },
    },
    oRes
  );
  assert.equal(oRes.statusCode, 201);
  const orderId = oRes.body.order.id;

  const pRes = createMockRes();
  await paymentHandler(
    { method: 'POST', url: `/api/v1/orders/${orderId}/payment`, body: {} },
    pRes
  );
  assert.equal(pRes.statusCode, 201);

  const hookRaw = JSON.stringify({
    id: 'http-evt-1',
    event: 'charge.success',
    data: { reference: pRes.body.payment.reference, amount: 20500, currency: 'ZAR' },
  });
  const wRes = createMockRes();
  await webhookHandler(
    {
      method: 'POST',
      body: Buffer.from(hookRaw),
      headers: { 'x-paystack-signature': signPaystackWebhookPayload(hookRaw, WEBHOOK_SECRET) },
    },
    wRes
  );
  assert.equal(wRes.statusCode, 200);
  assert.equal(wRes.body.orderStatus, 'paid');

  const sRes = createMockRes();
  await staffHandler(
    {
      method: 'POST',
      query: { id: orderId },
      body: {
        staffUser: DISPATCH_USER,
        eventType: 'dispatch',
        expectedVersion: 2,
        payload: { courierName: 'TCG', trackingNumber: 'TCG-HTTP-1' },
      },
    },
    sRes
  );
  assert.equal(sRes.statusCode, 200);
  assert.equal(sRes.body.order.status, 'dispatched');

  // Paystack adapter signature edge cases & live fetch branch via mock
  assert.equal(verifyPaystackWebhookSignature({ rawBody: '{}', signature: 'short', secretKey: 'k' }), false);
  assert.equal(
    verifyPaystackWebhookSignature({
      rawBody: '{}',
      signature: '0'.repeat(128),
      secretKey: 'k',
    }),
    false
  );
  assert.throws(() => signPaystackWebhookPayload('{}', ''), (e) => e.code === 'MISSING_PAYSTACK_SECRET');

  const liveAdapter = createPaystackAdapter({
    secretKey: 'sk_live_mock_only',
    fetchImpl: async (url) => ({
      ok: true,
      json: async () =>
        url.includes('initialize')
          ? { status: true, data: { authorization_url: 'https://checkout.paystack.com/x', access_code: 'ac_x' } }
          : { status: true, data: { status: 'success', amount: 20500, currency: 'ZAR' } },
    }),
  });
  const initLive = await liveAdapter.initializeTransaction({
    reference: 'REF-LIVE-1',
    amountCents: 20500,
    currency: 'ZAR',
  });
  assert.equal(initLive.mode, 'live');
  const verLive = await liveAdapter.verifyTransaction('REF-LIVE-1');
  assert.equal(verLive.status, 'success');

  // Default catalog sanity: pure-honey-500g exists and is priced at R130
  const prod500 = PRODUCTS.find((p) => p.id === 'pure-honey-500g');
  assert.equal(prod500.price, 130);
});

test('multi-line order creation rolls back earlier hold if stock ledger fails on line 2', async () => {
  const customLedger = createStockLedger([
    { id: 'pure-honey-500g', variantId: 'pure-honey-500g', batchCode: 'B1', onHandUnits: 5 },
    { id: 'edge-499-99', variantId: 'edge-499-99', batchCode: 'B2', onHandUnits: 0 },
  ]);
  const { service } = createServiceHarness({ stockLedger: customLedger });
  const q = service.createQuote({
    lines: [
      { sku: 'pure-honey-500g', quantity: 2 },
      { sku: 'edge-499-99', quantity: 1 },
    ],
  });
  await assert.rejects(
    () =>
      service.createOrder({
        quoteId: q.id,
        checkoutKey: 'checkout-rollback-1',
        delivery: VALID_DELIVERY,
      }),
    (e) => e.code === 'INSUFFICIENT_AVAILABLE_STOCK'
  );
  assert.equal(customLedger.getAvailableUnits('pure-honey-500g'), 5);
});

test('branch coverage: http helpers, paystack adapter errors, and commerce edge validations', async () => {
  const { readJsonBody, sendError, extractRouteParamId } = await import('../api/_lib/http.js');

  // readJsonBody: empty, string, rawBody+object, async stream
  assert.deepEqual((await readJsonBody({ body: '' })).body, {});
  assert.deepEqual((await readJsonBody({ body: '{"a":1}' })).body, { a: 1 });
  assert.deepEqual(
    (await readJsonBody({ rawBody: Buffer.from('{"b":2}'), body: { b: 2 } })).body,
    { b: 2 }
  );
  const streamReq = {
    async *[Symbol.asyncIterator]() {
      yield Buffer.from('{"c":');
      yield '3}';
    },
  };
  assert.deepEqual((await readJsonBody(streamReq)).body, { c: 3 });

  // sendError: 500 unknown error redacts details; 400 preserves details
  const r500 = createMockRes();
  sendError(r500, new Error('secret stack'));
  assert.equal(r500.statusCode, 500);
  assert.equal(r500.body.code, 'INTERNAL_SERVER_ERROR');
  assert.equal(r500.body.error.includes('secret'), false);

  const rDetails = createMockRes();
  const detailErr = new Error('Bad address');
  detailErr.code = 'INVALID_DELIVERY_ADDRESS';
  detailErr.details = { postalCode: 'Required' };
  sendError(rDetails, detailErr);
  assert.equal(rDetails.statusCode, 400);
  assert.deepEqual(rDetails.body.details, { postalCode: 'Required' });

  // extractRouteParamId: array query param & x-vercel-original-path
  assert.equal(extractRouteParamId({ query: { id: ['ord-arr'] } }, /orders\/([^/]+)/), 'ord-arr');
  assert.equal(
    extractRouteParamId(
      { headers: { 'x-vercel-original-path': '/api/v1/orders/ord-hdr/payment' } },
      /^\/api\/v1\/orders\/([^/]+)\/payment\/?$/
    ),
    'ord-hdr'
  );

  // Paystack adapter validation, verifyHook, test_adapter fallback, and live error branches
  const testAdapter = createPaystackAdapter({ secretKey: 'sk_test_only' });
  await assert.rejects(
    () => testAdapter.initializeTransaction({ reference: '', amountCents: 100 }),
    (e) => e.code === 'INVALID_REFERENCE'
  );
  await assert.rejects(
    () => testAdapter.initializeTransaction({ reference: 'R1', amountCents: 0 }),
    (e) => e.code === 'INVALID_AMOUNT'
  );
  await assert.rejects(
    () => testAdapter.initializeTransaction({ reference: 'R1', amountCents: 100, currency: 'USD' }),
    (e) => e.code === 'INVALID_CURRENCY'
  );
  await assert.rejects(() => testAdapter.verifyTransaction(''), (e) => e.code === 'INVALID_REFERENCE');
  assert.equal((await testAdapter.verifyTransaction('REF-TEST')).status, 'pending');

  const hookAdapter = createPaystackAdapter({
    secretKey: 'sk_test_only',
    verifyHook: async (ref) => ({ reference: ref, status: 'success', amountCents: 20500 }),
  });
  assert.equal((await hookAdapter.verifyTransaction('REF-HOOK')).status, 'success');

  const failingLive = createPaystackAdapter({
    secretKey: 'sk_live_fail',
    fetchImpl: async () => ({ ok: false, json: async () => ({ status: false, message: 'down' }) }),
  });
  await assert.rejects(
    () => failingLive.initializeTransaction({ reference: 'R2', amountCents: 100 }),
    (e) => e.code === 'PAYSTACK_INITIALIZE_FAILED'
  );
  await assert.rejects(
    () => failingLive.verifyTransaction('R2'),
    (e) => e.code === 'PAYSTACK_VERIFY_FAILED'
  );

  // Commerce service edge validations
  const { service } = createServiceHarness();
  await assert.rejects(
    () => service.createOrder({ quoteId: 'q', checkoutKey: 'key-123456', delivery: VALID_DELIVERY, route: 'carrier' }),
    (e) => e.code === 'INVALID_ROUTE'
  );
  await assert.rejects(
    () => service.createOrder({ quoteId: 'q', checkoutKey: 'short', delivery: VALID_DELIVERY }),
    (e) => e.code === 'INVALID_CHECKOUT_KEY'
  );
  await assert.rejects(
    () => service.createOrder({ checkoutKey: 'long-key-123', delivery: VALID_DELIVERY }),
    (e) => e.code === 'QUOTE_REQUIRED'
  );
  await assert.rejects(
    () => service.createOrder({ quoteId: 'no-quote', checkoutKey: 'long-key-123', delivery: VALID_DELIVERY }),
    (e) => e.code === 'QUOTE_NOT_FOUND'
  );

  const q = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  await assert.rejects(
    () => service.createOrder({ quoteId: q.id, checkoutKey: 'long-key-addr', delivery: { name: 'A' } }),
    (e) => e.code === 'INVALID_DELIVERY_ADDRESS'
  );
  await assert.rejects(
    () => service.createPaymentAttempt({ orderId: 'missing-order' }),
    (e) => e.code === 'ORDER_NOT_FOUND'
  );

  // Invalid webhook JSON and missing fields with valid signature
  const badJsonBody = '{not-json';
  await assert.rejects(
    () =>
      service.processPaymentWebhook({
        rawBody: badJsonBody,
        signature: signPaystackWebhookPayload(badJsonBody, WEBHOOK_SECRET),
      }),
    (e) => e.code === 'INVALID_WEBHOOK_PAYLOAD'
  );
  const missingFieldsBody = JSON.stringify({ event: 'charge.success' });
  await assert.rejects(
    () =>
      service.processPaymentWebhook({
        rawBody: missingFieldsBody,
        signature: signPaystackWebhookPayload(missingFieldsBody, WEBHOOK_SECRET),
      }),
    (e) => e.code === 'INVALID_WEBHOOK_PAYLOAD'
  );

  // Staff edge validations: missing order, duplicate bank ref, refund without capture, bad refund inputs, missing courier
  await assert.rejects(
    () => service.applyStaffOrderEvent({ orderId: 'missing', staffUser: OPS_USER, eventType: 'cancel', expectedVersion: 1 }),
    (e) => e.code === 'ORDER_NOT_FOUND'
  );
  const oA = await service.createOrder({ quoteId: q.id, checkoutKey: 'edge-order-a', delivery: VALID_DELIVERY });
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oA.order.id,
        staffUser: FINANCE_USER,
        eventType: 'refund',
        expectedVersion: 1,
        payload: { amountCents: 100, reason: 'No capture yet' },
      }),
    (e) => e.code === 'PAYMENT_NOT_CAPTURED'
  );
  await service.applyStaffOrderEvent({
    orderId: oA.order.id,
    staffUser: FINANCE_USER,
    eventType: 'confirm_assisted_payment',
    expectedVersion: 1,
    payload: { bankReference: 'DUP-REF-1', settledAmountCents: 20500 },
  });
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oA.order.id,
        staffUser: FINANCE_USER,
        eventType: 'refund',
        expectedVersion: 2,
        payload: { amountCents: 0, reason: 'Bad' },
      }),
    (e) => e.code === 'INVALID_AMOUNT'
  );
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oA.order.id,
        staffUser: FINANCE_USER,
        eventType: 'refund',
        expectedVersion: 2,
        payload: { amountCents: 500, reason: '' },
      }),
    (e) => e.code === 'REFUND_REASON_REQUIRED'
  );
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oA.order.id,
        staffUser: DISPATCH_USER,
        eventType: 'dispatch',
        expectedVersion: 2,
        payload: { courierName: '', trackingNumber: '' },
      }),
    (e) => e.code === 'COURIER_DETAILS_REQUIRED'
  );
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oA.order.id,
        staffUser: OPS_USER,
        eventType: 'cancel',
        expectedVersion: 2,
      }),
    (e) => e.code === 'ORDER_NOT_CANCELLABLE'
  );

  const qB = service.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  const oB = await service.createOrder({ quoteId: qB.id, checkoutKey: 'edge-order-b', delivery: VALID_DELIVERY });
  await assert.rejects(
    () =>
      service.applyStaffOrderEvent({
        orderId: oB.order.id,
        staffUser: FINANCE_USER,
        eventType: 'confirm_assisted_payment',
        expectedVersion: 1,
        payload: { bankReference: 'DUP-REF-1', settledAmountCents: 20500 },
      }),
    (e) => e.code === 'DUPLICATE_BANK_REFERENCE'
  );

  // Route handler error branches: missing orderId, replay 200, array signature header
  const ordersHandler = createOrdersHandler(service);
  const paymentHandler = createOrdersPaymentHandler(service);
  const staffHandler = createStaffOrderEventsHandler(service);
  const webhookHandler = createPaymentWebhookHandler(service, () => WEBHOOK_SECRET);

  const replayRes = createMockRes();
  await ordersHandler(
    { method: 'POST', body: { quoteId: q.id, checkoutKey: 'edge-order-a', delivery: VALID_DELIVERY } },
    replayRes
  );
  assert.equal(replayRes.statusCode, 200);

  const missingPayId = createMockRes();
  await paymentHandler({ method: 'POST', url: '/api/v1/bad', body: {} }, missingPayId);
  assert.equal(missingPayId.statusCode, 400);

  const missingStaffId = createMockRes();
  await staffHandler({ method: 'POST', url: '/api/v1/bad', body: {} }, missingStaffId);
  assert.equal(missingStaffId.statusCode, 400);

  const badSigWebhook = createMockRes();
  await webhookHandler(
    { method: 'POST', body: '{}', headers: { 'X-Paystack-Signature': ['invalid'] } },
    badSigWebhook
  );
  assert.equal(badSigWebhook.statusCode, 401);
});
