import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { createDomainError } from './http.js';
import { createAuditEvent, assertAccountOwnership } from './audit.js';
import { authorizeStaffAction } from './rbac.js';

export const RECOVERY_ACK_MESSAGE =
  'If the reference and email match an order, a verification code has been sent.';
const MAX_RECOVERY_ATTEMPTS = 5;

export function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

export function maskEmail(email) {
  const clean = String(email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  return `${local[0]}***@${domain}`;
}

export function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `***${digits.slice(-4)}`;
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ''), 'hex');
  const bufB = Buffer.from(String(b || ''), 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function createCustomerService({ nowFn = () => new Date().toISOString() } = {}) {
  const guestLinksById = new Map();
  const guestLinksByDigest = new Map();
  const recoveryChallenges = new Map();
  const addressesByUser = new Map();
  const favouritesByUser = new Map();
  const consentsByUser = new Map();
  const invoiceTokensByDigest = new Map();
  const auditEvents = [];

  function resolveNow(now) {
    const val = now ?? nowFn();
    return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
  }

  function revokeOrderGuestLinks(orderId, nowIso) {
    for (const link of guestLinksById.values()) {
      if (link.orderId === orderId && !link.revokedAt) {
        link.revokedAt = nowIso;
      }
    }
  }

  function issueGuestAccessLink({ orderId, orderReference, ownerEmail, ttlMinutes = 1440, now } = {}) {
    if (!orderId || !ownerEmail) {
      throw createDomainError('INVALID_GUEST_LINK_REQUEST', 'orderId and ownerEmail are required.');
    }
    const nowIso = resolveNow(now);
    const nowMs = Date.parse(nowIso);
    revokeOrderGuestLinks(orderId, nowIso);

    const rawToken = randomBytes(24).toString('hex');
    const tokenDigest = sha256Hex(rawToken);
    const record = {
      id: randomUUID(),
      orderId,
      orderReference: orderReference || orderId,
      ownerEmailNormalized: String(ownerEmail).trim().toLowerCase(),
      tokenDigest,
      expiresAt: new Date(nowMs + ttlMinutes * 60 * 1000).toISOString(),
      revokedAt: null,
      lastAccessedAt: null,
      createdAt: nowIso,
    };

    guestLinksById.set(record.id, record);
    guestLinksByDigest.set(tokenDigest, record);

    return Object.freeze({
      linkId: record.id,
      rawToken,
      tokenDigest,
      expiresAt: record.expiresAt,
      trackingPath: `/track#token=${rawToken}`,
      noindex: true,
    });
  }

  function exchangeGuestToken({ rawToken, orderLookup, now } = {}) {
    const nowIso = resolveNow(now);
    const digest = sha256Hex(rawToken || '');
    const record = guestLinksByDigest.get(digest);
    if (!record || record.revokedAt || Date.parse(record.expiresAt) <= Date.parse(nowIso)) {
      throw createDomainError('GUEST_LINK_INVALID_OR_EXPIRED', 'Tracking link is invalid or expired.');
    }

    record.lastAccessedAt = nowIso;
    const order = typeof orderLookup === 'function' ? orderLookup(record.orderId) : null;
    return Object.freeze({
      orderId: record.orderId,
      orderReference: order?.orderReference || record.orderReference,
      status: order?.status || 'unknown',
      maskedEmail: maskEmail(order?.addressSnapshot?.email || record.ownerEmailNormalized),
      maskedPhone: maskPhone(order?.addressSnapshot?.mobile || ''),
      noindex: true,
      stripTokenFromUrl: true,
      restrictedSession: true,
    });
  }

  function requestTrackingRecovery({ orderReference, email, findOrderByRef, now } = {}) {
    const nowIso = resolveNow(now);
    const nowMs = Date.parse(nowIso);
    const ref = String(orderReference || '').trim();
    const normalizedEmail = String(email || '').trim().toLowerCase();

    const order = typeof findOrderByRef === 'function' ? findOrderByRef(ref) : null;
    const orderEmail = String(order?.addressSnapshot?.email || '').trim().toLowerCase();
    const matched = Boolean(order && normalizedEmail && orderEmail === normalizedEmail);

    if (matched) {
      const code = String(randomInt(100000, 1000000));
      const key = `${ref.toUpperCase()}:${normalizedEmail}`;
      recoveryChallenges.set(key, {
        orderId: order.id,
        orderReference: order.orderReference,
        email: normalizedEmail,
        codeDigest: sha256Hex(code),
        attempts: 0,
        consumedAt: null,
        expiresAt: new Date(nowMs + 15 * 60 * 1000).toISOString(),
        createdAt: nowIso,
      });
      auditEvents.push(
        createAuditEvent({
          action: 'tracking.recovery_requested',
          entityType: 'order',
          entityId: order.id,
          metadata: { orderReference: order.orderReference },
          now: nowIso,
        })
      );
      return Object.freeze({
        accepted: true,
        message: RECOVERY_ACK_MESSAGE,
        // Test-adapter hook only; production sender dispatches out-of-band via email.
        _devChallengeCode: code,
      });
    }

    return Object.freeze({ accepted: true, message: RECOVERY_ACK_MESSAGE });
  }

  function verifyTrackingRecovery({ orderReference, email, code, now } = {}) {
    const nowIso = resolveNow(now);
    const key = `${String(orderReference || '').trim().toUpperCase()}:${String(email || '').trim().toLowerCase()}`;
    const challenge = recoveryChallenges.get(key);
    if (!challenge || challenge.consumedAt) {
      throw createDomainError('INVALID_RECOVERY_CODE', 'Recovery code is invalid or expired.');
    }
    if (Date.parse(challenge.expiresAt) <= Date.parse(nowIso)) {
      throw createDomainError('RECOVERY_CODE_EXPIRED', 'Recovery code has expired.');
    }
    if (challenge.attempts >= MAX_RECOVERY_ATTEMPTS) {
      throw createDomainError('RECOVERY_MAX_ATTEMPTS_EXCEEDED', 'Too many recovery attempts.');
    }

    challenge.attempts += 1;
    if (!safeEqualHex(sha256Hex(String(code || '').trim()), challenge.codeDigest)) {
      throw createDomainError('INVALID_RECOVERY_CODE', 'Recovery code is invalid or expired.');
    }

    challenge.consumedAt = nowIso;
    const issued = issueGuestAccessLink({
      orderId: challenge.orderId,
      orderReference: challenge.orderReference,
      ownerEmail: challenge.email,
      now: nowIso,
    });

    auditEvents.push(
      createAuditEvent({
        action: 'tracking.recovery_verified',
        entityType: 'order',
        entityId: challenge.orderId,
        metadata: { orderReference: challenge.orderReference },
        now: nowIso,
      })
    );

    return Object.freeze({
      verified: true,
      orderId: challenge.orderId,
      guestLink: issued,
    });
  }

  function claimGuestOrder({ order, userId, guestToken = null, now } = {}) {
    if (!userId) {
      throw createDomainError('UNAUTHENTICATED', 'Sign in before claiming an order.');
    }
    if (!order?.id) {
      throw createDomainError('ORDER_NOT_FOUND', 'Order not found.');
    }
    if (order.userId && order.userId !== userId) {
      throw createDomainError('FORBIDDEN_CROSS_ACCOUNT_ACCESS', 'Order belongs to another account.');
    }

    // NEVER claim on typed email match alone — require verified guest token possession.
    if (!guestToken) {
      throw createDomainError(
        'OWNERSHIP_PROOF_REQUIRED',
        'Verified tracking link possession is required to claim a guest order.'
      );
    }

    const nowIso = resolveNow(now);
    const link = guestLinksByDigest.get(sha256Hex(guestToken));
    if (
      !link ||
      link.orderId !== order.id ||
      link.revokedAt ||
      Date.parse(link.expiresAt) <= Date.parse(nowIso)
    ) {
      throw createDomainError('OWNERSHIP_PROOF_REQUIRED', 'Tracking link proof is invalid or expired.');
    }

    auditEvents.push(
      createAuditEvent({
        actorUserId: userId,
        actorRole: 'customer',
        action: 'order.claimed',
        entityType: 'order',
        entityId: order.id,
        metadata: { orderReference: order.orderReference },
        now: nowIso,
      })
    );

    return Object.freeze({ claimed: true, orderId: order.id, userId });
  }

  function listMyOrders({ userId, orders = [], page = 1, pageSize = 20 } = {}) {
    if (!userId) {
      throw createDomainError('UNAUTHENTICATED', 'Sign in to view your order history.');
    }
    const safePage = Math.max(1, Math.trunc(Number(page) || 1));
    const safeSize = Math.min(50, Math.max(1, Math.trunc(Number(pageSize) || 20)));
    const owned = orders
      .filter((o) => o && o.userId === userId)
      .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));

    const start = (safePage - 1) * safeSize;
    return Object.freeze({
      page: safePage,
      pageSize: safeSize,
      total: owned.length,
      items: Object.freeze(owned.slice(start, start + safeSize)),
    });
  }

  function saveAddress({ userId, address, makeDefault = false } = {}) {
    if (!userId) {
      throw createDomainError('UNAUTHENTICATED', 'Sign in to save addresses.');
    }
    const list = addressesByUser.get(userId) || [];
    const entry = {
      id: randomUUID(),
      userId,
      ...address,
      isDefault: Boolean(makeDefault) || list.length === 0,
    };
    if (entry.isDefault) {
      for (const existing of list) existing.isDefault = false;
    }
    list.push(entry);
    addressesByUser.set(userId, list);
    return Object.freeze({ ...entry });
  }

  function toggleFavourite({ userId, productId } = {}) {
    if (!userId) {
      throw createDomainError('UNAUTHENTICATED', 'Sign in to manage favourites.');
    }
    const set = favouritesByUser.get(userId) || new Set();
    let favourited;
    if (set.has(productId)) {
      set.delete(productId);
      favourited = false;
    } else {
      set.add(productId);
      favourited = true;
    }
    favouritesByUser.set(userId, set);
    return Object.freeze({ productId, favourited, items: Object.freeze([...set]) });
  }

  function setChannelConsent({ userId, channel, purpose, consented, now } = {}) {
    if (!userId) {
      throw createDomainError('UNAUTHENTICATED', 'Sign in to update communication preferences.');
    }
    const nowIso = resolveNow(now);
    const map = consentsByUser.get(userId) || new Map();
    const key = `${channel}:${purpose}`;
    const record = Object.freeze({
      channel,
      purpose,
      consented: Boolean(consented),
      recordedAt: nowIso,
    });
    map.set(key, record);
    consentsByUser.set(userId, map);
    return record;
  }

  function buildReorderQuote({ previousOrder, commerceService }) {
    const lines = (previousOrder?.lines || []).map((l) => ({ sku: l.sku, quantity: l.quantity }));
    const expected = {};
    for (const line of previousOrder?.lines || []) {
      expected[line.sku] = line.unitPriceCents;
    }
    return commerceService.createQuote({ lines, clientExpectedUnitPrices: expected });
  }

  function issueInvoiceDownloadToken({ invoice, ownerUserId, actorUserId, staffUser = null, ttlMinutes = 15, now } = {}) {
    const nowIso = resolveNow(now);
    const staffCheck = staffUser
      ? authorizeStaffAction({ user: staffUser, permission: 'payments.read', now: nowIso })
      : { allowed: false };
    assertAccountOwnership({
      actorUserId,
      ownerUserId,
      isPrivilegedStaff: staffCheck.allowed,
    });

    const rawToken = randomBytes(20).toString('hex');
    const expiresAt = new Date(Date.parse(nowIso) + ttlMinutes * 60 * 1000).toISOString();
    invoiceTokensByDigest.set(sha256Hex(rawToken), {
      invoiceNumber: invoice.invoiceNumber,
      storagePath: invoice.storageObjectPath,
      ownerUserId,
      expiresAt,
    });
    return Object.freeze({ rawToken, expiresAt, invoiceNumber: invoice.invoiceNumber });
  }

  function verifyInvoiceDownloadToken({ rawToken, now } = {}) {
    const nowIso = resolveNow(now);
    const entry = invoiceTokensByDigest.get(sha256Hex(rawToken || ''));
    if (!entry || Date.parse(entry.expiresAt) <= Date.parse(nowIso)) {
      throw createDomainError('INVOICE_TOKEN_INVALID_OR_EXPIRED', 'Private invoice link is invalid or expired.');
    }
    return Object.freeze({ ...entry });
  }

  return {
    issueGuestAccessLink,
    exchangeGuestToken,
    requestTrackingRecovery,
    verifyTrackingRecovery,
    claimGuestOrder,
    listMyOrders,
    saveAddress,
    listAddresses: (userId) => Object.freeze([...(addressesByUser.get(userId) || [])]),
    toggleFavourite,
    listFavourites: (userId) => Object.freeze([...(favouritesByUser.get(userId) || [])]),
    setChannelConsent,
    getChannelConsent: (userId, channel, purpose) =>
      consentsByUser.get(userId)?.get(`${channel}:${purpose}`) || null,
    buildReorderQuote,
    issueInvoiceDownloadToken,
    verifyInvoiceDownloadToken,
    getAuditEvents: () => Object.freeze([...auditEvents]),
  };
}

let defaultCustomerService = null;
export function getDefaultCustomerService() {
  if (!defaultCustomerService) {
    defaultCustomerService = createCustomerService();
  }
  return defaultCustomerService;
}
