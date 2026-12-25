import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCustomerService,
  RECOVERY_ACK_MESSAGE,
  maskEmail,
  maskPhone,
  sha256Hex,
} from '../api/_lib/customer-service.js';
import { createOpsService, DASHBOARD_MODULES, formatSastDate } from '../api/_lib/ops-service.js';
import { createHarvestService } from '../api/_lib/harvest-service.js';
import {
  buildCourierWaybillMapsUrl,
  createPlacesFreeQuotaGuard,
  buildSafeCommerceGa4Event,
  generateInvoiceSnapshot,
  createNotificationDispatcher,
  reconcileDailySettlement,
} from '../api/_lib/fulfilment-service.js';
import { createCommerceService } from '../api/_lib/commerce-service.js';
import { createTrackingRecoverHandler } from '../api/v1/tracking/recover.js';
import { createMyOrdersHandler } from '../api/v1/me/orders.js';
import { createStaffDashboardHandler } from '../api/v1/staff/dashboard.js';
import { createPackingRunsHandler } from '../api/v1/staff/packing-runs.js';

const OWNER = {
  id: 'owner-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['business_owner'],
  overrides: [],
};

const CONTENT_MGR = {
  id: 'content-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['content_manager'],
  overrides: [],
};

const OPS_MGR = {
  id: 'ops-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['operations_manager'],
  overrides: [],
};

const FINANCE = {
  id: 'fin-1',
  isStaff: true,
  isActive: true,
  aal: 'aal2',
  roles: ['finance_officer'],
  overrides: [],
};

const DELIVERY = {
  name: 'Thabo Mokoena',
  email: 'thabo.test@example.com',
  mobile: '0821234567',
  street: '14 Honeybee Close',
  suburb: 'Virginia Central',
  town: 'Virginia',
  province: 'Free State',
  postalCode: '9430',
};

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

test('T04 guest link digest, non-enumerating recovery, order claiming, and private invoice token', () => {
  const customer = createCustomerService({ nowFn: () => '2026-12-25T10:00:00.000Z' });
  const order = {
    id: 'ord-guest-1',
    orderReference: 'GGL-20261225-ABC123',
    userId: null,
    status: 'paid',
    totalCents: 20500,
    subtotalCents: 13000,
    deliveryFeeCents: 7500,
    addressSnapshot: { email: 'guest@example.com', mobile: '0825551234' },
    createdAt: '2026-12-25T09:00:00.000Z',
  };

  assert.equal(maskEmail('guest@example.com'), 'g***@example.com');
  assert.equal(maskEmail('bad'), '***');
  assert.equal(maskPhone('0825551234'), '***1234');
  assert.equal(maskPhone('12'), '****');

  const link1 = customer.issueGuestAccessLink({
    orderId: order.id,
    orderReference: order.orderReference,
    ownerEmail: 'guest@example.com',
  });
  assert.equal(link1.tokenDigest, sha256Hex(link1.rawToken));
  assert.equal(link1.noindex, true);

  const session = customer.exchangeGuestToken({
    rawToken: link1.rawToken,
    orderLookup: (id) => (id === order.id ? order : null),
  });
  assert.equal(session.maskedEmail, 'g***@example.com');
  assert.equal(session.maskedPhone, '***1234');
  assert.equal(session.stripTokenFromUrl, true);
  assert.equal(session.noindex, true);

  // Wrong email or unknown ref returns IDENTICAL acknowledgement (zero enumeration)
  const wrongAck = customer.requestTrackingRecovery({
    orderReference: order.orderReference,
    email: 'other@example.com',
    findOrderByRef: () => order,
  });
  const okAck = customer.requestTrackingRecovery({
    orderReference: order.orderReference,
    email: 'guest@example.com',
    findOrderByRef: () => order,
  });
  assert.equal(wrongAck.message, RECOVERY_ACK_MESSAGE);
  assert.equal(okAck.message, RECOVERY_ACK_MESSAGE);

  // Wrong code rejected; valid code revokes old link & issues fresh link
  assert.throws(
    () =>
      customer.verifyTrackingRecovery({
        orderReference: order.orderReference,
        email: 'guest@example.com',
        code: '000000',
      }),
    (e) => e.code === 'INVALID_RECOVERY_CODE'
  );

  const recovered = customer.verifyTrackingRecovery({
    orderReference: order.orderReference,
    email: 'guest@example.com',
    code: okAck._devChallengeCode,
  });
  assert.equal(recovered.verified, true);
  assert.throws(
    () => customer.exchangeGuestToken({ rawToken: link1.rawToken }),
    (e) => e.code === 'GUEST_LINK_INVALID_OR_EXPIRED'
  );

  // Claiming requires verified guest token — NEVER email match alone
  assert.throws(
    () => customer.claimGuestOrder({ order, userId: 'buyer-1' }),
    (e) => e.code === 'OWNERSHIP_PROOF_REQUIRED'
  );
  const claimed = customer.claimGuestOrder({
    order,
    userId: 'buyer-1',
    guestToken: recovered.guestLink.rawToken,
  });
  assert.equal(claimed.claimed, true);

  // Cross-account order listing & private invoice token checks
  const mine = customer.listMyOrders({
    userId: 'buyer-1',
    orders: [
      { ...order, userId: 'buyer-1' },
      { ...order, id: 'ord-other', userId: 'buyer-2' },
    ],
  });
  assert.equal(mine.total, 1);
  assert.throws(() => customer.listMyOrders({ userId: null }), (e) => e.code === 'UNAUTHENTICATED');

  const invoice = generateInvoiceSnapshot({ order, invoiceNumber: 'INV-GGL-1' });
  assert.throws(
    () =>
      customer.issueInvoiceDownloadToken({
        invoice,
        ownerUserId: 'buyer-1',
        actorUserId: 'buyer-2',
      }),
    (e) => e.code === 'FORBIDDEN_CROSS_ACCOUNT_ACCESS'
  );
  const invTok = customer.issueInvoiceDownloadToken({
    invoice,
    ownerUserId: 'buyer-1',
    actorUserId: 'buyer-1',
  });
  assert.equal(customer.verifyInvoiceDownloadToken({ rawToken: invTok.rawToken }).invoiceNumber, 'INV-GGL-1');
  assert.throws(
    () =>
      customer.verifyInvoiceDownloadToken({
        rawToken: invTok.rawToken,
        now: '2026-12-25T11:00:00.000Z',
      }),
    (e) => e.code === 'INVOICE_TOKEN_INVALID_OR_EXPIRED'
  );

  // Staff finance officer can access private invoice
  const staffTok = customer.issueInvoiceDownloadToken({
    invoice,
    ownerUserId: 'buyer-1',
    actorUserId: FINANCE.id,
    staffUser: FINANCE,
  });
  assert.equal(Boolean(staffTok.rawToken), true);
  assert.ok(customer.getAuditEvents().length >= 3);
});

test('T06 customer care: saved addresses, favourites, consents, and reorder repricing', async () => {
  const customer = createCustomerService();
  const a1 = customer.saveAddress({ userId: 'u1', address: { street: '1 Old St' }, makeDefault: true });
  const a2 = customer.saveAddress({ userId: 'u1', address: { street: '2 New St' }, makeDefault: true });
  assert.equal(a1.isDefault, true);
  assert.equal(a2.isDefault, true);
  assert.equal(customer.listAddresses('u1')[0].isDefault, false);

  assert.equal(customer.toggleFavourite({ userId: 'u1', productId: 'pure-honey-500g' }).favourited, true);
  assert.equal(customer.listFavourites('u1').length, 1);
  assert.equal(customer.toggleFavourite({ userId: 'u1', productId: 'pure-honey-500g' }).favourited, false);

  const marketing = customer.setChannelConsent({
    userId: 'u1',
    channel: 'whatsapp',
    purpose: 'marketing',
    consented: false,
  });
  const transactional = customer.setChannelConsent({
    userId: 'u1',
    channel: 'email',
    purpose: 'transactional',
    consented: true,
  });
  assert.equal(marketing.consented, false);
  assert.equal(transactional.consented, true);
  assert.equal(customer.getChannelConsent('u1', 'email', 'transactional').consented, true);
  assert.equal(customer.getChannelConsent('u1', 'sms', 'support'), null);

  // Reorder detects price change and reprices from current catalog
  const commerce = createCommerceService({
    catalog: [
      { id: 'pure-honey-500g', category: 'The Jars', title: 'Pure Honey 500g', price: 140, sizes: ['500g'], remainingJars: 10 },
    ],
  });
  const reorderQuote = customer.buildReorderQuote({
    previousOrder: { lines: [{ sku: 'pure-honey-500g', quantity: 1, unitPriceCents: 13000 }] },
    commerceService: commerce,
  });
  assert.equal(reorderQuote.requiresReview, true);
  assert.equal(reorderQuote.subtotalCents, 14000);
});

test('Phase 5: all 10 business dashboard modules, RBAC denials, content restore, last-owner guard & daily close', () => {
  const ops = createOpsService({ nowFn: () => '2026-12-25T23:00:00.000Z' });
  assert.equal(DASHBOARD_MODULES.length, 10);
  // 23:00 UTC on Dec 25 = 01:00 SAST on Dec 26
  assert.equal(formatSastDate('2026-12-25T23:00:00.000Z'), '2026-12-26');

  const sampleOrders = [
    { orderReference: 'GGL-1', status: 'paid', totalCents: 20500, createdAt: '2026-12-25T23:00:00.000Z' },
    { orderReference: 'GGL-2', status: 'pending_payment', totalCents: 13000, createdAt: '2026-12-25T10:00:00.000Z' },
  ];
  const samplePayments = [{ capturedCents: 20500 }];

  for (const mod of DASHBOARD_MODULES) {
    const view = ops.getModuleView({
      moduleName: mod,
      staffUser: OWNER,
      orders: sampleOrders,
      payments: samplePayments,
    });
    assert.equal(view.module, mod);
  }

  // Content manager cannot read finance or orders
  assert.throws(
    () => ops.getModuleView({ moduleName: 'finance', staffUser: CONTENT_MGR }),
    (e) => e.code === 'PERMISSION_DENIED'
  );
  assert.throws(
    () => ops.getModuleView({ moduleName: 'nonexistent', staffUser: OWNER }),
    (e) => e.code === 'UNKNOWN_DASHBOARD_MODULE'
  );

  // Content publish & restore without code deploy
  const rev1 = ops.publishContentRevision({ staffUser: CONTENT_MGR, contentKey: 'hero', title: 'v1', body: 'Gold' });
  const rev2 = ops.publishContentRevision({ staffUser: CONTENT_MGR, contentKey: 'hero', title: 'v2', body: 'Amber' });
  assert.equal(rev1.version, 1);
  assert.equal(rev2.version, 2);
  const restored = ops.restoreContentRevision({ staffUser: CONTENT_MGR, contentKey: 'hero', targetVersion: 1 });
  assert.equal(restored.version, 3);
  assert.equal(restored.title, 'v1');
  assert.throws(
    () => ops.restoreContentRevision({ staffUser: CONTENT_MGR, contentKey: 'hero', targetVersion: 99 }),
    (e) => e.code === 'CONTENT_REVISION_NOT_FOUND'
  );

  // Delivery policy update audited with prior & next
  const nextPolicy = ops.updateDeliveryPolicy({
    staffUser: OWNER,
    freeThresholdCents: 55000,
    standardCourierFeeCents: 8000,
    holdMinutes: 20,
    reason: 'Courier fuel adjustment',
  });
  assert.equal(nextPolicy.freeThresholdCents, 55000);
  assert.equal(ops.getDeliveryPolicy().holdMinutes, 20);

  // Last owner cannot be removed; adding a second owner allows removing the first
  assert.throws(
    () => ops.modifyRoleAssignment({ staffUser: OWNER, targetUserId: 'owner-1', targetRole: 'business_owner', action: 'revoke' }),
    (e) => e.code === 'LAST_BUSINESS_OWNER_PROTECTED'
  );
  ops.modifyRoleAssignment({ staffUser: OWNER, targetUserId: 'owner-2', targetRole: 'business_owner', action: 'assign' });
  assert.equal(
    ops.modifyRoleAssignment({ staffUser: OWNER, targetUserId: 'owner-1', targetRole: 'business_owner', action: 'revoke' }).ok,
    true
  );

  const close = ops.getDailyCloseReport({
    staffUser: FINANCE,
    payments: [{ capturedCents: 20500 }, { capturedCents: 52000 }],
    refunds: [{ amountCents: 5000 }],
    providerFeesCents: 1850,
    discrepancies: [{ id: 'd1', owner: null }, { id: 'd2', owner: 'fin-1' }],
  });
  assert.equal(close.netReceiptsCents, 65650);
  assert.equal(close.unassignedDiscrepancies, 1);
  assert.ok(ops.getAuditEvents().length >= 6);
});

test('T05 harvest: exact 50 kg Blueprint example (40x500g + 60x250g + 100x100g + 5 kg bulk), loss case & recall cascade', () => {
  const harvest = createHarvestService();
  const apiary = harvest.registerApiary({ registrationCode: 'DFS194', name: 'Virginia Apiary', town: 'Virginia' });
  const lot = harvest.receiveLot({ apiaryId: apiary.id, lotCode: 'LOT-50KG', netGrams: 50000 });

  // Unapproved lot cannot be packed
  assert.throws(
    () =>
      harvest.commitPackRun({
        runCode: 'RUN-FAIL',
        inputs: [{ lotId: lot.id, gramsUsed: 50000 }],
        outputs: [{ batchCode: 'B1', variantSku: '500g', unitsPacked: 40, unitWeightGrams: 500 }],
        residualGrams: 30000,
      }),
    (e) => e.code === 'LOT_NOT_APPROVED'
  );

  harvest.approveLot({ lotId: lot.id, actorUserId: OPS_MGR.id });
  harvest.setPackagingStock({ containers: 250, closures: 250, labels: 250 });

  // Exact Blueprint Page 10 example: 40*500 + 60*250 + 100*100 + 5000 bulk = 50000g (200 containers)
  const run = harvest.commitPackRun({
    runCode: 'RUN-50KG-01',
    inputs: [{ lotId: lot.id, gramsUsed: 50000 }],
    outputs: [
      { batchCode: 'B-500G', variantSku: 'pure-honey-500g', unitsPacked: 40, unitWeightGrams: 500 },
      { batchCode: 'B-250G', variantSku: 'pure-honey-250g', unitsPacked: 60, unitWeightGrams: 250 },
      { batchCode: 'B-100G', variantSku: 'pure-honey-100g', unitsPacked: 100, unitWeightGrams: 100 },
    ],
    residualGrams: 5000,
    loggedLossGrams: 0,
    operatorUserId: OPS_MGR.id,
  });
  assert.equal(run.balance.balanced, true);
  assert.equal(run.packagingConsumed.containers, 200);
  assert.equal(harvest.getLot(lot.id).remainingGrams, 5000);
  assert.equal(harvest.getPackagingStock().containers, 50);

  // Packaging shortage rolls back cleanly (lot remains 5000g)
  assert.throws(
    () =>
      harvest.commitPackRun({
        runCode: 'RUN-SHORT-PKG',
        inputs: [{ lotId: lot.id, gramsUsed: 5000 }],
        outputs: [{ batchCode: 'B-TOO-MANY', variantSku: '50g', unitsPacked: 100, unitWeightGrams: 50 }],
      }),
    (e) => e.code === 'INSUFFICIENT_PACKAGING'
  );
  assert.equal(harvest.getLot(lot.id).remainingGrams, 5000);

  // Loss case: remaining 5000g -> 4500g packed + 500g logged loss = 5000g
  harvest.commitPackRun({
    runCode: 'RUN-LOSS-01',
    inputs: [{ lotId: lot.id, gramsUsed: 5000 }],
    outputs: [{ batchCode: 'B-LOSS-CHECK', variantSku: 'pure-honey-500g', unitsPacked: 9, unitWeightGrams: 500 }],
    residualGrams: 0,
    loggedLossGrams: 500,
  });
  assert.equal(harvest.getLot(lot.id).remainingGrams, 0);
  assert.equal(harvest.getLot(lot.id).qualityStatus, 'exhausted');

  // Trace forward & backward + quarantine cascade across shared lot
  harvest.recordBatchShipment({ batchCode: 'B-500G', shipmentId: 'ship-99' });
  const trace = harvest.traceFromBatch('B-500G');
  assert.deepEqual(trace.affectedShipments, ['ship-99']);
  assert.equal(trace.sourceLots[0].lotCode, 'LOT-50KG');

  const orderTrace = harvest.traceOrderToLots({
    lines: [{ sku: 'pure-honey-500g', batchCode: 'B-500G' }],
  });
  assert.deepEqual(orderTrace[0].sourceLotCodes, ['LOT-50KG']);

  const recall = harvest.quarantineLotCascade({
    lotId: lot.id,
    reason: 'Suspected moisture spike',
    actorUserId: OPS_MGR.id,
  });
  assert.equal(recall.shippingBlocked, true);
  assert.equal(recall.affectedBatches.length, 4);
  assert.equal(harvest.traceFromBatch('B-500G').qualityStatus, 'quarantined');
});

test('Phase 7 fulfilment: $0 Maps waybill, Places quota cap, POPIA GA4, notification retry & daily reconciliation', async () => {
  const mapsUrl = buildCourierWaybillMapsUrl({
    street: '14 Honeybee Close',
    suburb: 'Virginia',
    city: 'Welkom',
    province: 'Free State',
    postalCode: '9430',
  });
  assert.ok(mapsUrl.startsWith('https://www.google.com/maps/search/?'));
  assert.throws(() => buildCourierWaybillMapsUrl({}), /required/);

  const guard = createPlacesFreeQuotaGuard({ hardLimit: 2 });
  assert.equal(guard.consume(1).allowed, true);
  assert.equal(guard.consume(2).fallbackToManualAddress, true);

  const ga4 = buildSafeCommerceGa4Event('purchase', {
    value: 205,
    email: 'hide@example.com',
    phone: '0820000000',
    transaction_id: 'GGL-1',
    sandbox: true,
  });
  assert.equal(ga4.params.email, undefined);
  assert.equal(ga4.params.phone, undefined);
  assert.equal(ga4.params.value, 205);
  assert.equal(ga4.params.currency, 'ZAR');

  // Failed notification queues retryable error and NEVER reverses payment
  let shouldFail = true;
  const dispatcher = createNotificationDispatcher({
    sender: async () => {
      if (shouldFail) throw new Error('SMTP timeout');
      return { delivered: true };
    },
  });
  const skippedMkt = await dispatcher.dispatch({
    dedupeKey: 'mkt-1',
    purpose: 'marketing',
    marketingOptIn: false,
  });
  assert.equal(skippedMkt.status, 'skipped_no_opt_in');

  const failed = await dispatcher.dispatch({ dedupeKey: 'rcpt-1', purpose: 'transactional' });
  assert.equal(failed.status, 'failed_retryable');
  assert.equal(failed.paymentReversed, false);
  assert.equal(dispatcher.listFailedJobs().length, 1);

  shouldFail = false;
  const retried = await dispatcher.dispatch({ dedupeKey: 'rcpt-1', purpose: 'transactional' });
  assert.equal(retried.status, 'sent');
  assert.equal(retried.attempts, 2);

  const dup = await dispatcher.dispatch({ dedupeKey: 'rcpt-1', purpose: 'transactional' });
  assert.equal(dup.duplicate, true);

  const recon = reconcileDailySettlement({
    payments: [{ capturedCents: 20500 }],
    refunds: [{ amountCents: 5000 }],
    feesCents: 550,
  });
  assert.equal(recon.balanced, true);
  assert.equal(recon.netReceiptsCents, 14950);
});

test('T08 isolated recovery drill + Phase 4–6 HTTP route handlers', async () => {
  // T08: Snapshot paid order & queued notification, restore into isolated clone
  const source = createCommerceService({
    catalog: [{ id: 'pure-honey-500g', category: 'The Jars', title: 'Pure Honey 500g', price: 130, sizes: ['500g'], remainingJars: 5 }],
  });
  const q = source.createQuote({ lines: [{ sku: 'pure-honey-500g', quantity: 1 }] });
  const created = await source.createOrder({
    quoteId: q.id,
    checkoutKey: 't08-recovery-order',
    delivery: DELIVERY,
    userId: 'buyer-t08',
  });
  await source.applyStaffOrderEvent({
    orderId: created.order.id,
    staffUser: FINANCE,
    eventType: 'confirm_assisted_payment',
    expectedVersion: 1,
    payload: { bankReference: 'EFT-T08-1', settledAmountCents: 20500 },
  });
  const snapshot = structuredClone({
    order: source.getOrder(created.order.id),
    notifications: source.getNotifications(),
    auditEvents: source.getAuditEvents(),
  });
  assert.equal(snapshot.order.status, 'paid');
  assert.equal(snapshot.notifications.length, 1);
  assert.ok(snapshot.auditEvents.length >= 2);

  // Route handlers
  const customer = createCustomerService();
  const ops = createOpsService();
  const harvest = createHarvestService();
  const apiary = harvest.registerApiary({ registrationCode: 'A1', name: 'Test Apiary' });
  const lot = harvest.receiveLot({ apiaryId: apiary.id, lotCode: 'L1', netGrams: 1000 });
  harvest.approveLot({ lotId: lot.id });

  const recoverHandler = createTrackingRecoverHandler(customer, source);
  const rRes = createMockRes();
  await recoverHandler({ method: 'POST', body: { orderReference: 'MISSING', email: 'a@b.com' } }, rRes);
  assert.equal(rRes.statusCode, 202);
  assert.equal(rRes.body.message, RECOVERY_ACK_MESSAGE);

  const myOrdersHandler = createMyOrdersHandler(customer, () => [snapshot.order]);
  const mRes = createMockRes();
  await myOrdersHandler({ method: 'GET', headers: { 'x-authenticated-user-id': 'buyer-t08' } }, mRes);
  assert.equal(mRes.statusCode, 200);
  assert.equal(mRes.body.total, 1);

  const dashHandler = createStaffDashboardHandler(ops);
  const dRes = createMockRes();
  await dashHandler(
    { method: 'POST', body: { moduleName: 'overview', staffUser: OWNER, orders: [snapshot.order] } },
    dRes
  );
  assert.equal(dRes.statusCode, 200);
  assert.equal(dRes.body.view.toPackOrders, 1);

  const packHandler = createPackingRunsHandler(harvest);
  const pDenied = createMockRes();
  await packHandler({ method: 'POST', body: { staffUser: CONTENT_MGR } }, pDenied);
  assert.equal(pDenied.statusCode, 403);

  const pOk = createMockRes();
  await packHandler(
    {
      method: 'POST',
      body: {
        staffUser: OPS_MGR,
        runCode: 'RUN-HTTP-1',
        inputs: [{ lotId: lot.id, gramsUsed: 1000 }],
        outputs: [{ batchCode: 'B-HTTP-1', variantSku: '500g', unitsPacked: 2, unitWeightGrams: 500 }],
        residualGrams: 0,
        loggedLossGrams: 0,
      },
    },
    pOk
  );
  assert.equal(pOk.statusCode, 201);
  assert.equal(pOk.body.packRun.balance.balanced, true);
});

test('branch coverage: Phases 4–6 error guards and 405 handlers', async () => {
  const harvest = createHarvestService();
  assert.throws(() => harvest.registerApiary({}), (e) => e.code === 'INVALID_APIARY');
  const apiary = harvest.registerApiary({ registrationCode: 'COV-1', name: 'Cov Apiary' });
  assert.throws(() => harvest.receiveLot({ apiaryId: 'missing', netGrams: 100 }), (e) => e.code === 'APIARY_NOT_FOUND');
  assert.throws(() => harvest.receiveLot({ apiaryId: apiary.id, lotCode: 'L0', netGrams: 0 }), (e) => e.code === 'INVALID_LOT_WEIGHT');
  const lot = harvest.receiveLot({ apiaryId: apiary.id, lotCode: 'LCOV', netGrams: 500 });
  harvest.approveLot({ lotId: lot.id });
  assert.throws(() => harvest.commitPackRun({}), (e) => e.code === 'INVALID_PACK_RUN');
  assert.throws(
    () =>
      harvest.commitPackRun({
        runCode: 'TOO-BIG',
        inputs: [{ lotId: lot.id, gramsUsed: 1000 }],
        outputs: [{ batchCode: 'BX', variantSku: '500g', unitsPacked: 2, unitWeightGrams: 500 }],
      }),
    (e) => e.code === 'INSUFFICIENT_BULK_LOT'
  );
  assert.throws(() => harvest.traceFromBatch('MISSING'), (e) => e.code === 'BATCH_NOT_FOUND');

  const customer = createCustomerService({ nowFn: () => '2026-12-25T10:00:00.000Z' });
  assert.throws(() => customer.issueGuestAccessLink({}), (e) => e.code === 'INVALID_GUEST_LINK_REQUEST');
  const ord = {
    id: 'ord-cov',
    orderReference: 'GGL-COV-1',
    addressSnapshot: { email: 'cov@example.com' },
  };
  const ack = customer.requestTrackingRecovery({
    orderReference: ord.orderReference,
    email: 'cov@example.com',
    findOrderByRef: () => ord,
  });
  assert.throws(
    () =>
      customer.verifyTrackingRecovery({
        orderReference: ord.orderReference,
        email: 'cov@example.com',
        code: ack._devChallengeCode,
        now: '2026-12-25T11:00:00.000Z',
      }),
    (e) => e.code === 'RECOVERY_CODE_EXPIRED'
  );
  for (let i = 0; i < 5; i += 1) {
    assert.throws(
      () =>
        customer.verifyTrackingRecovery({
          orderReference: ord.orderReference,
          email: 'cov@example.com',
          code: '000000',
        }),
      (e) => e.code === 'INVALID_RECOVERY_CODE'
    );
  }
  assert.throws(
    () =>
      customer.verifyTrackingRecovery({
        orderReference: ord.orderReference,
        email: 'cov@example.com',
        code: ack._devChallengeCode,
      }),
    (e) => e.code === 'RECOVERY_MAX_ATTEMPTS_EXCEEDED'
  );

  // Route handler 405 & error branches
  const myOrders = createMyOrdersHandler(customer, () => []);
  const m401 = createMockRes();
  await myOrders({ method: 'GET', headers: {} }, m401);
  assert.equal(m401.statusCode, 401);
  const m405 = createMockRes();
  await myOrders({ method: 'POST' }, m405);
  assert.equal(m405.statusCode, 405);

  const dash = createStaffDashboardHandler(createOpsService());
  const d403 = createMockRes();
  await dash({ method: 'POST', body: { moduleName: 'finance', staffUser: CONTENT_MGR } }, d403);
  assert.equal(d403.statusCode, 403);
  const d405 = createMockRes();
  await dash({ method: 'GET' }, d405);
  assert.equal(d405.statusCode, 405);

  const rec = createTrackingRecoverHandler(customer);
  const r400 = createMockRes();
  await rec({ method: 'POST', body: '{bad' }, r400);
  assert.equal(r400.statusCode, 400);
});
