import { randomUUID } from 'node:crypto';
import { PRODUCTS } from '../../src/data/catalog.js';
import {
  retailCartSummary,
  validateDeliveryDetails,
  isServiceEnquiry,
  toCents,
} from '../../src/utils/retail-checkout.js';
import { buildWhatsAppOrderMessage } from '../../src/utils/whatsapp-order.js';
import { createStockLedger } from './stock-ledger.js';
import { authorizeStaffAction } from './rbac.js';
import { createAuditEvent, assertAccountOwnership } from './audit.js';
import { createPaystackAdapter, verifyPaystackWebhookSignature } from './paystack-adapter.js';
import { createDomainError } from './http.js';

export const QUOTE_HOLD_MINUTES = 15;
const VALID_ORDER_ROUTES = new Set(['online', 'whatsapp']);

function deepFreeze(value) {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => deepFreeze(item)));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepFreeze(v);
    }
    return Object.freeze(out);
  }
  return value;
}

function buildOrderReference(nowIso) {
  const datePart = nowIso.slice(0, 10).replace(/-/g, '');
  const suffix = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `GGL-${datePart}-${suffix}`;
}

function createCatalogIndex(catalog) {
  const map = new Map();
  for (const product of catalog) {
    if (!product?.id || map.has(product.id)) continue;
    map.set(product.id, product);
  }
  return map;
}

function createDefaultStockLedger(catalog) {
  const items = [];
  const seen = new Set();
  for (const product of catalog) {
    if (!product?.id || seen.has(product.id) || isServiceEnquiry(product)) continue;
    seen.add(product.id);
    items.push({
      id: product.id,
      variantId: product.id,
      lotId: product.batchNumber || null,
      batchCode: product.batchNumber || product.id,
      onHandUnits: Number.isInteger(product.remainingJars) ? product.remainingJars : 50,
      qualityStatus: 'approved',
      lotQualityStatus: 'approved',
    });
  }
  return createStockLedger(items);
}

function buildWhatsAppDraftForOrder(order) {
  const deliveryArea = [
    order.addressSnapshot.suburb,
    order.addressSnapshot.town,
    order.addressSnapshot.province,
  ]
    .filter(Boolean)
    .join(', ');

  const cartItems = order.lines.map((line) => ({
    id: line.sku,
    title: line.title,
    selectedSize: line.selectedSize,
    price: line.unitPriceCents / 100,
    quantity: line.quantity,
  }));

  const message = buildWhatsAppOrderMessage({
    cartItems,
    shipping: order.deliveryFeeCents / 100,
    total: order.totalCents / 100,
    orderRef: order.orderReference,
    deliveryArea,
  });

  return Object.freeze({
    orderReference: order.orderReference,
    deliveryArea,
    paymentProven: false,
    message,
  });
}

function assertStaffPermission(staffUser, permission, nowIso) {
  const check = authorizeStaffAction({ user: staffUser, permission, now: nowIso });
  if (!check.allowed) {
    throw createDomainError(
      check.reason,
      `Staff action denied (${permission}): ${check.reason}.`
    );
  }
  return check;
}

export function createCommerceService({
  catalog = PRODUCTS,
  stockLedger = null,
  paystackAdapter = null,
  nowFn = () => new Date().toISOString(),
  webhookSecret = process.env.PAYSTACK_SECRET_KEY || '',
} = {}) {
  const catalogIndex = createCatalogIndex(catalog);
  const ledger = stockLedger || createDefaultStockLedger(catalog);
  const paystack = paystackAdapter || createPaystackAdapter({ secretKey: webhookSecret });

  const quotes = new Map();
  const orders = new Map();
  const ordersByCheckoutKey = new Map();
  const paymentsByOrderId = new Map();
  const paymentsByRef = new Map();
  const usedBankRefs = new Set();
  const providerEvents = new Map();
  const refundsByPaymentId = new Map();
  const shipmentsByOrderId = new Map();
  const notificationJobs = new Map();
  const auditEvents = [];

  function resolveNow(now) {
    const val = now ?? nowFn();
    return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
  }

  function recordAudit(entry) {
    const event = createAuditEvent(entry);
    auditEvents.push(event);
    return event;
  }

  function enqueueNotificationOnce({ dedupeKey, channel, templateKey, orderId, payload, nowIso }) {
    if (notificationJobs.has(dedupeKey)) {
      return { queued: false, duplicate: true, job: notificationJobs.get(dedupeKey) };
    }
    const job = Object.freeze({
      id: randomUUID(),
      dedupeKey,
      channel,
      templateKey,
      orderId,
      payload: deepFreeze(payload),
      status: 'queued',
      createdAt: nowIso,
    });
    notificationJobs.set(dedupeKey, job);
    return { queued: true, duplicate: false, job };
  }

  function createQuote({
    lines,
    userId = null,
    clientExpectedUnitPrices = {},
    now,
  } = {}) {
    if (!Array.isArray(lines) || lines.length === 0) {
      throw createDomainError('EMPTY_BASKET', 'Your bag is empty. Add at least one item before requesting a quote.');
    }

    const nowIso = resolveNow(now);
    const nowMs = Date.parse(nowIso);
    const normalizedLines = [];
    const changedLines = [];
    const summaryInput = [];

    for (const rawLine of lines) {
      const sku = String(rawLine?.sku || rawLine?.id || '').trim();
      const qty = rawLine?.quantity;
      if (!sku) {
        throw createDomainError('UNKNOWN_SKU', 'Each quote line must specify a product sku.');
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        throw createDomainError('INVALID_QUANTITY', `Quantity for ${sku} must be a positive integer.`);
      }

      const product = catalogIndex.get(sku);
      if (!product) {
        throw createDomainError('UNKNOWN_SKU', `Unknown product SKU: ${sku}.`);
      }
      if (isServiceEnquiry(product)) {
        throw createDomainError(
          'ENQUIRY_ONLY_ITEM',
          `${product.title} is enquiry-only and cannot enter retail checkout.`
        );
      }

      const unitPriceCents = toCents(product.price);
      const selectedSize = String(rawLine?.selectedSize || product.sizes?.[0] || 'Standard');
      let availableUnits = 0;
      try {
        availableUnits = ledger.getAvailableUnits(product.id);
      } catch {
        availableUnits = 0;
      }

      const expected = clientExpectedUnitPrices?.[sku];
      if (Number.isInteger(expected) && expected !== unitPriceCents) {
        changedLines.push({
          sku,
          reason: 'PRICE_CHANGED',
          expectedUnitPriceCents: expected,
          currentUnitPriceCents: unitPriceCents,
        });
      }
      if (availableUnits < qty) {
        changedLines.push({
          sku,
          reason: 'INSUFFICIENT_STOCK',
          requestedQuantity: qty,
          availableUnits,
        });
      }

      normalizedLines.push({
        sku,
        title: product.title,
        selectedSize,
        batchCode: product.batchNumber || product.id,
        quantity: qty,
        unitPriceCents,
        lineTotalCents: unitPriceCents * qty,
        availableUnits,
      });

      summaryInput.push({
        id: sku,
        category: product.category,
        price: unitPriceCents / 100,
        quantity: qty,
      });
    }

    const summary = retailCartSummary(summaryInput);
    const quote = deepFreeze({
      id: randomUUID(),
      userId,
      currency: 'ZAR',
      lines: normalizedLines,
      subtotalCents: summary.subtotalCents,
      deliveryFeeCents: summary.shippingCents,
      totalCents: summary.totalCents,
      changedLines,
      requiresReview: changedLines.length > 0,
      status: 'active',
      createdAt: nowIso,
      expiresAt: new Date(nowMs + QUOTE_HOLD_MINUTES * 60 * 1000).toISOString(),
    });

    quotes.set(quote.id, quote);
    return quote;
  }

  async function createOrder({
    quoteId,
    checkoutKey,
    delivery,
    route = 'online',
    userId = null,
    now,
  } = {}) {
    const normalizedRoute = String(route || 'online').trim().toLowerCase();
    if (!VALID_ORDER_ROUTES.has(normalizedRoute)) {
      throw createDomainError('INVALID_ROUTE', `Route must be online or whatsapp (received ${route}).`);
    }

    const key = String(checkoutKey || '').trim();
    if (key.length < 8) {
      throw createDomainError('INVALID_CHECKOUT_KEY', 'A unique checkoutKey (min 8 chars) is required.');
    }

    if (ordersByCheckoutKey.has(key)) {
      const existing = ordersByCheckoutKey.get(key);
      return {
        order: deepFreeze(existing),
        idempotentReplay: true,
        whatsappDraft: existing.route === 'whatsapp' ? buildWhatsAppDraftForOrder(existing) : null,
      };
    }

    if (!quoteId) {
      throw createDomainError('QUOTE_REQUIRED', 'quoteId is required to create an order.');
    }
    const quote = quotes.get(quoteId);
    if (!quote) {
      throw createDomainError('QUOTE_NOT_FOUND', `Quote not found: ${quoteId}.`);
    }

    const nowIso = resolveNow(now);
    const nowMs = Date.parse(nowIso);
    if (Date.parse(quote.expiresAt) <= nowMs) {
      throw createDomainError('QUOTE_EXPIRED', 'Quote has expired. Request a fresh quote before checkout.');
    }

    const addressValidation = validateDeliveryDetails(delivery);
    if (!addressValidation.valid) {
      throw createDomainError(
        'INVALID_DELIVERY_ADDRESS',
        'Delivery address is incomplete or outside serviceable South African provinces.',
        addressValidation.errors
      );
    }

    const holdExpiresAt = new Date(nowMs + QUOTE_HOLD_MINUTES * 60 * 1000).toISOString();
    const reservationIds = [];
    const orderLines = [];

    try {
      for (const line of quote.lines) {
        const reservation = await ledger.reserveStock({
          stockItemId: line.sku,
          checkoutKey: `${key}:${line.sku}`,
          quantity: line.quantity,
          expiresAt: holdExpiresAt,
          now: nowIso,
        });
        reservationIds.push({
          reservationId: reservation.id,
          stockItemId: line.sku,
          orderLineId: null,
          quantity: line.quantity,
        });
        orderLines.push({
          id: randomUUID(),
          sku: line.sku,
          title: line.title,
          selectedSize: line.selectedSize,
          batchCode: line.batchCode,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          lineTotalCents: line.lineTotalCents,
          reservationId: reservation.id,
        });
      }
    } catch (err) {
      if (typeof ledger.releaseReservation === 'function') {
        for (const held of reservationIds) {
          await ledger.releaseReservation({
            reservationId: held.reservationId,
            reason: 'order_creation_rollback',
          });
        }
      }
      throw err;
    }

    const orderId = randomUUID();
    const order = {
      id: orderId,
      orderReference: buildOrderReference(nowIso),
      checkoutKey: key,
      quoteId: quote.id,
      userId: userId ?? quote.userId ?? null,
      route: normalizedRoute,
      currency: 'ZAR',
      subtotalCents: quote.subtotalCents,
      deliveryFeeCents: quote.deliveryFeeCents,
      totalCents: quote.totalCents,
      status: 'pending_payment',
      version: 1,
      holdExpiresAt,
      lines: orderLines,
      addressSnapshot: { ...addressValidation.normalized },
      allocations: [],
      statusEvents: [
        {
          fromStatus: null,
          toStatus: 'pending_payment',
          actorUserId: userId ?? null,
          reason: `Order created via ${normalizedRoute} route`,
          createdAt: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    orders.set(orderId, order);
    ordersByCheckoutKey.set(key, order);
    recordAudit({
      actorUserId: order.userId,
      actorRole: order.userId ? 'customer' : 'guest',
      action: 'order.created',
      entityType: 'order',
      entityId: orderId,
      metadata: {
        orderReference: order.orderReference,
        route: order.route,
        totalCents: order.totalCents,
      },
      now: nowIso,
    });

    const whatsappDraft =
      normalizedRoute === 'whatsapp' ? buildWhatsAppDraftForOrder(order) : null;

    return {
      order: deepFreeze(order),
      idempotentReplay: false,
      whatsappDraft,
    };
  }

  async function createPaymentAttempt({
    orderId,
    actorUserId = null,
    isPrivilegedStaff = false,
    now,
  } = {}) {
    const order = orders.get(orderId);
    if (!order) {
      throw createDomainError('ORDER_NOT_FOUND', `Order not found: ${orderId}.`);
    }

    if (order.userId) {
      assertAccountOwnership({
        actorUserId,
        ownerUserId: order.userId,
        isPrivilegedStaff,
      });
    }

    if (order.status !== 'pending_payment') {
      throw createDomainError(
        'ORDER_NOT_PAYABLE',
        `Order ${order.orderReference} is ${order.status} and cannot start a new payment.`
      );
    }

    const nowIso = resolveNow(now);
    if (Date.parse(order.holdExpiresAt) <= Date.parse(nowIso)) {
      throw createDomainError(
        'RESERVATION_EXPIRED',
        `Reservation for order ${order.orderReference} expired. Re-quote to confirm stock.`
      );
    }

    const existingList = paymentsByOrderId.get(order.id) || [];
    const activeAttempt = existingList.find((p) => p.status === 'pending');
    if (activeAttempt) {
      return { payment: deepFreeze(activeAttempt), reused: true };
    }

    const reference = `${order.orderReference}-PAY-${existingList.length + 1}`;
    const init = await paystack.initializeTransaction({
      reference,
      email: order.addressSnapshot.email,
      amountCents: order.totalCents,
      currency: 'ZAR',
      metadata: { orderId: order.id, orderReference: order.orderReference },
    });

    const payment = {
      id: randomUUID(),
      orderId: order.id,
      provider: 'paystack',
      reference: init.reference,
      currency: 'ZAR',
      amountCents: order.totalCents,
      capturedCents: 0,
      status: 'pending',
      mode: init.mode,
      authorizationUrl: init.authorizationUrl,
      accessCode: init.accessCode,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    existingList.push(payment);
    paymentsByOrderId.set(order.id, existingList);
    paymentsByRef.set(payment.reference, payment);

    return { payment: deepFreeze(payment), reused: false };
  }

  async function processPaymentWebhook({ rawBody, signature, secretKey = webhookSecret, now } = {}) {
    const validSig = verifyPaystackWebhookSignature({ rawBody, signature, secretKey });
    if (!validSig) {
      throw createDomainError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed.');
    }

    let event;
    try {
      event = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || ''));
    } catch {
      throw createDomainError('INVALID_WEBHOOK_PAYLOAD', 'Webhook body must be valid JSON.');
    }

    const eventId = String(event?.id ?? event?.data?.id ?? event?.data?.reference ?? '').trim();
    const eventType = String(event?.event || '').trim();
    const reference = String(event?.data?.reference || '').trim();
    if (!eventId || !eventType || !reference) {
      throw createDomainError(
        'INVALID_WEBHOOK_PAYLOAD',
        'Webhook payload requires event id, event type, and data.reference.'
      );
    }

    const dedupeKey = `paystack:${eventId}:${eventType}`;
    if (providerEvents.has(dedupeKey)) {
      return {
        processed: false,
        duplicate: true,
        status: providerEvents.get(dedupeKey).status,
        orderId: providerEvents.get(dedupeKey).orderId,
      };
    }

    const nowIso = resolveNow(now);
    const payment = paymentsByRef.get(reference);
    if (!payment) {
      const record = { dedupeKey, status: 'unmatched_reference', orderId: null, receivedAt: nowIso };
      providerEvents.set(dedupeKey, record);
      recordAudit({
        action: 'webhook.unmatched',
        entityType: 'provider_event',
        entityId: dedupeKey,
        metadata: { reference, eventType },
        now: nowIso,
      });
      return { processed: false, duplicate: false, status: 'unmatched_reference', orderId: null };
    }

    const order = orders.get(payment.orderId);

    if (eventType === 'charge.failed') {
      payment.status = 'failed';
      payment.updatedAt = nowIso;
      const record = { dedupeKey, status: 'failed_recorded', orderId: order.id, receivedAt: nowIso };
      providerEvents.set(dedupeKey, record);
      recordAudit({
        action: 'payment.failed',
        entityType: 'payment',
        entityId: payment.id,
        metadata: { orderReference: order.orderReference, reference },
        now: nowIso,
      });
      return {
        processed: true,
        duplicate: false,
        status: 'failed_recorded',
        orderId: order.id,
        orderStatus: order.status,
      };
    }

    if (eventType !== 'charge.success') {
      const record = { dedupeKey, status: 'ignored_event_type', orderId: order.id, receivedAt: nowIso };
      providerEvents.set(dedupeKey, record);
      return { processed: false, duplicate: false, status: 'ignored_event_type', orderId: order.id };
    }

    const paidCurrency = String(event?.data?.currency || '').toUpperCase();
    const paidAmountCents = event?.data?.amount;
    if (paidCurrency !== 'ZAR' || paidAmountCents !== order.totalCents) {
      const record = { dedupeKey, status: 'review_required', orderId: order.id, reason: 'PAYMENT_AMOUNT_MISMATCH', receivedAt: nowIso };
      providerEvents.set(dedupeKey, record);
      recordAudit({
        action: 'payment.review_required',
        entityType: 'payment',
        entityId: payment.id,
        metadata: {
          reason: 'PAYMENT_AMOUNT_MISMATCH',
          expectedCents: order.totalCents,
          receivedCents: paidAmountCents,
          currency: paidCurrency,
        },
        now: nowIso,
      });
      return {
        processed: false,
        duplicate: false,
        status: 'review_required',
        reason: 'PAYMENT_AMOUNT_MISMATCH',
        orderId: order.id,
      };
    }

    if (Date.parse(order.holdExpiresAt) <= Date.parse(nowIso)) {
      const record = { dedupeKey, status: 'review_required', orderId: order.id, reason: 'LATE_PAYMENT_AFTER_EXPIRY', receivedAt: nowIso };
      providerEvents.set(dedupeKey, record);
      recordAudit({
        action: 'payment.review_required',
        entityType: 'payment',
        entityId: payment.id,
        metadata: {
          reason: 'LATE_PAYMENT_AFTER_EXPIRY',
          holdExpiresAt: order.holdExpiresAt,
          reference,
        },
        now: nowIso,
      });
      return {
        processed: false,
        duplicate: false,
        status: 'review_required',
        reason: 'LATE_PAYMENT_AFTER_EXPIRY',
        orderId: order.id,
      };
    }

    payment.status = 'captured';
    payment.capturedCents = order.totalCents;
    payment.verifiedAt = nowIso;
    payment.updatedAt = nowIso;

    for (const line of order.lines) {
      const allocation = await ledger.convertReservationToAllocation({
        reservationId: line.reservationId,
        orderLineId: line.id,
        paymentVerified: true,
      });
      order.allocations.push(allocation);
    }

    order.status = 'paid';
    order.version += 1;
    order.updatedAt = nowIso;
    order.statusEvents.push({
      fromStatus: 'pending_payment',
      toStatus: 'paid',
      actorUserId: null,
      reason: `Verified Paystack payment ${reference}`,
      createdAt: nowIso,
    });

    const receipt = enqueueNotificationOnce({
      dedupeKey: `receipt:${order.id}`,
      channel: 'email',
      templateKey: 'order_receipt',
      orderId: order.id,
      payload: { orderReference: order.orderReference, totalCents: order.totalCents },
      nowIso,
    });

    providerEvents.set(dedupeKey, { dedupeKey, status: 'captured', orderId: order.id, receivedAt: nowIso });
    recordAudit({
      action: 'payment.captured',
      entityType: 'payment',
      entityId: payment.id,
      metadata: { orderReference: order.orderReference, amountCents: order.totalCents },
      now: nowIso,
    });

    return {
      processed: true,
      duplicate: false,
      status: 'captured',
      orderId: order.id,
      orderStatus: order.status,
      receiptQueued: receipt.queued,
    };
  }

  async function applyStaffOrderEvent({
    orderId,
    staffUser,
    eventType,
    expectedVersion,
    payload = {},
    now,
  } = {}) {
    const order = orders.get(orderId);
    if (!order) {
      throw createDomainError('ORDER_NOT_FOUND', `Order not found: ${orderId}.`);
    }

    const nowIso = resolveNow(now);

    if (expectedVersion !== order.version) {
      throw createDomainError(
        'STALE_ORDER_VERSION',
        `Expected version ${expectedVersion} does not match current version ${order.version}.`
      );
    }

    if (eventType === 'confirm_assisted_payment') {
      assertStaffPermission(staffUser, 'payments.reconcile', nowIso);

      if (payload.screenshotOnly === true) {
        throw createDomainError(
          'SCREENSHOT_ONLY_INSUFFICIENT',
          'A payment screenshot alone is insufficient; verify settled bank funds first.'
        );
      }
      const bankReference = String(payload.bankReference || '').trim();
      if (!bankReference) {
        throw createDomainError('BANK_REFERENCE_REQUIRED', 'A unique bankReference is required.');
      }
      if (usedBankRefs.has(bankReference)) {
        throw createDomainError('DUPLICATE_BANK_REFERENCE', `Bank reference already used: ${bankReference}.`);
      }
      if (payload.settledAmountCents !== order.totalCents) {
        throw createDomainError(
          'SETTLEMENT_AMOUNT_MISMATCH',
          `Settled amount ${payload.settledAmountCents} does not equal order total ${order.totalCents}.`
        );
      }
      if (order.status !== 'pending_payment') {
        throw createDomainError('ORDER_NOT_PAYABLE', `Order ${order.orderReference} is ${order.status}.`);
      }

      const payment = {
        id: randomUUID(),
        orderId: order.id,
        provider: 'eft',
        reference: bankReference,
        currency: 'ZAR',
        amountCents: order.totalCents,
        capturedCents: order.totalCents,
        status: 'captured',
        verifiedBy: staffUser.id,
        verifiedAt: payload.verifiedAt || nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      usedBankRefs.add(bankReference);
      const list = paymentsByOrderId.get(order.id) || [];
      list.push(payment);
      paymentsByOrderId.set(order.id, list);
      paymentsByRef.set(bankReference, payment);

      for (const line of order.lines) {
        const allocation = await ledger.convertReservationToAllocation({
          reservationId: line.reservationId,
          orderLineId: line.id,
          paymentVerified: true,
        });
        order.allocations.push(allocation);
      }

      order.status = 'paid';
      order.version += 1;
      order.updatedAt = nowIso;
      order.statusEvents.push({
        fromStatus: 'pending_payment',
        toStatus: 'paid',
        actorUserId: staffUser.id,
        reason: `Verified assisted settlement ${bankReference}`,
        createdAt: nowIso,
      });

      enqueueNotificationOnce({
        dedupeKey: `receipt:${order.id}`,
        channel: 'email',
        templateKey: 'order_receipt',
        orderId: order.id,
        payload: { orderReference: order.orderReference, totalCents: order.totalCents },
        nowIso,
      });

      recordAudit({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'payment.assisted_confirmed',
        entityType: 'payment',
        entityId: payment.id,
        metadata: { orderReference: order.orderReference, bankReference, amountCents: order.totalCents },
        now: nowIso,
      });

      return { order: deepFreeze(order), payment: deepFreeze(payment) };
    }

    if (eventType === 'dispatch') {
      assertStaffPermission(staffUser, 'shipments.manage', nowIso);

      if (order.status !== 'paid') {
        throw createDomainError(
          'UNPAID_ORDER_DISPATCH_BLOCKED',
          `Order ${order.orderReference} is ${order.status}; unpaid orders cannot be dispatched.`
        );
      }

      const courierName = String(payload.courierName || '').trim();
      const trackingNumber = String(payload.trackingNumber || '').trim();
      if (!courierName || !trackingNumber) {
        throw createDomainError(
          'COURIER_DETAILS_REQUIRED',
          'courierName and trackingNumber are required to dispatch an order.'
        );
      }

      const shipmentId = randomUUID();
      const shipmentLines = [];
      for (const allocation of order.allocations) {
        await ledger.dispatchAllocation({ allocationId: allocation.id, shipmentId });
        const line = order.lines.find((l) => l.id === allocation.orderLineId);
        shipmentLines.push({
          orderLineId: allocation.orderLineId,
          allocationId: allocation.id,
          batchCode: line?.batchCode || allocation.stockItemId,
          quantity: allocation.quantity,
        });
      }

      const shipment = deepFreeze({
        id: shipmentId,
        orderId: order.id,
        courierName,
        trackingNumber,
        status: 'dispatched',
        lines: shipmentLines,
        dispatchedAt: nowIso,
        createdBy: staffUser.id,
      });
      shipmentsByOrderId.set(order.id, shipment);

      order.status = 'dispatched';
      order.version += 1;
      order.updatedAt = nowIso;
      order.statusEvents.push({
        fromStatus: 'paid',
        toStatus: 'dispatched',
        actorUserId: staffUser.id,
        reason: `Dispatched via ${courierName} (${trackingNumber})`,
        createdAt: nowIso,
      });

      enqueueNotificationOnce({
        dedupeKey: `tracking:${shipmentId}`,
        channel: 'email',
        templateKey: 'shipment_dispatched',
        orderId: order.id,
        payload: { orderReference: order.orderReference, courierName, trackingNumber },
        nowIso,
      });

      recordAudit({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'order.dispatched',
        entityType: 'shipment',
        entityId: shipmentId,
        metadata: { orderReference: order.orderReference, courierName, trackingNumber },
        now: nowIso,
      });

      return { order: deepFreeze(order), shipment };
    }

    if (eventType === 'refund') {
      assertStaffPermission(staffUser, 'refunds.approve', nowIso);

      const orderPayments = paymentsByOrderId.get(order.id) || [];
      const capturedPayment = orderPayments.find((p) => p.capturedCents > 0);
      if (!capturedPayment) {
        throw createDomainError(
          'PAYMENT_NOT_CAPTURED',
          `No captured payment found for order ${order.orderReference}.`
        );
      }

      const amountCents = payload.amountCents;
      if (!Number.isInteger(amountCents) || amountCents <= 0) {
        throw createDomainError('INVALID_AMOUNT', 'Refund amountCents must be a positive integer.');
      }

      const reason = String(payload.reason || '').trim();
      if (!reason) {
        throw createDomainError('REFUND_REASON_REQUIRED', 'A refund reason is required.');
      }

      const existingRefunds = refundsByPaymentId.get(capturedPayment.id) || [];
      const refundedTotal = existingRefunds.reduce((sum, r) => sum + r.amountCents, 0);
      if (refundedTotal + amountCents > capturedPayment.capturedCents) {
        throw createDomainError(
          'REFUND_EXCEEDS_CAPTURED_AMOUNT',
          `Refund total ${refundedTotal + amountCents} exceeds captured ${capturedPayment.capturedCents}.`
        );
      }

      const returnedFood = payload.returnedFood === true;
      const refund = Object.freeze({
        id: randomUUID(),
        paymentId: capturedPayment.id,
        orderId: order.id,
        amountCents,
        reason,
        returnedFood,
        disposition: returnedFood ? 'quarantined' : 'not_applicable',
        approvedBy: staffUser.id,
        createdAt: nowIso,
      });
      existingRefunds.push(refund);
      refundsByPaymentId.set(capturedPayment.id, existingRefunds);

      const newRefundedTotal = refundedTotal + amountCents;
      if (newRefundedTotal === capturedPayment.capturedCents) {
        const previousStatus = order.status;
        capturedPayment.status = 'refunded';
        order.status = 'refunded';
        order.version += 1;
        order.updatedAt = nowIso;
        order.statusEvents.push({
          fromStatus: previousStatus,
          toStatus: 'refunded',
          actorUserId: staffUser.id,
          reason,
          createdAt: nowIso,
        });
      } else {
        capturedPayment.status = 'partially_refunded';
      }

      recordAudit({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'payment.refunded',
        entityType: 'refund',
        entityId: refund.id,
        metadata: {
          orderReference: order.orderReference,
          amountCents,
          reason,
          disposition: refund.disposition,
        },
        now: nowIso,
      });

      return { order: deepFreeze(order), refund };
    }

    if (eventType === 'cancel') {
      assertStaffPermission(staffUser, 'orders.write', nowIso);

      if (order.status !== 'pending_payment') {
        throw createDomainError(
          'ORDER_NOT_CANCELLABLE',
          `Only pending_payment orders can be cancelled (current: ${order.status}).`
        );
      }

      if (typeof ledger.releaseReservation === 'function') {
        for (const line of order.lines) {
          await ledger.releaseReservation({
            reservationId: line.reservationId,
            reason: payload.reason || 'staff_cancelled',
          });
        }
      }

      order.status = 'cancelled';
      order.version += 1;
      order.updatedAt = nowIso;
      order.statusEvents.push({
        fromStatus: 'pending_payment',
        toStatus: 'cancelled',
        actorUserId: staffUser.id,
        reason: payload.reason || 'Cancelled by staff',
        createdAt: nowIso,
      });

      recordAudit({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'order.cancelled',
        entityType: 'order',
        entityId: order.id,
        metadata: { orderReference: order.orderReference },
        now: nowIso,
      });

      return { order: deepFreeze(order) };
    }

    throw createDomainError('INVALID_EVENT_TYPE', `Unsupported staff order event: ${eventType}.`);
  }

  return {
    ledger,
    createQuote,
    createOrder,
    createPaymentAttempt,
    processPaymentWebhook,
    applyStaffOrderEvent,
    getOrder: (orderId) => (orders.has(orderId) ? deepFreeze(orders.get(orderId)) : null),
    getNotifications: () => deepFreeze([...notificationJobs.values()]),
    getAuditEvents: () => deepFreeze([...auditEvents]),
  };
}

let defaultServiceInstance = null;

export function getDefaultCommerceService() {
  if (!defaultServiceInstance) {
    defaultServiceInstance = createCommerceService();
  }
  return defaultServiceInstance;
}
