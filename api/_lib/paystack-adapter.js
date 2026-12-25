import { createHmac, timingSafeEqual } from 'node:crypto';
import { createDomainError } from './http.js';

const HEX_SHA512_RE = /^[a-f0-9]{128}$/i;

export function signPaystackWebhookPayload(rawBody, secretKey) {
  if (!secretKey || typeof secretKey !== 'string') {
    throw createDomainError('MISSING_PAYSTACK_SECRET', 'PAYSTACK_SECRET_KEY is required to sign webhooks.');
  }
  const payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  return createHmac('sha512', secretKey).update(payload).digest('hex');
}

export function verifyPaystackWebhookSignature({ rawBody, signature, secretKey } = {}) {
  if (
    !secretKey ||
    typeof secretKey !== 'string' ||
    !signature ||
    typeof signature !== 'string' ||
    !HEX_SHA512_RE.test(signature.trim())
  ) {
    return false;
  }

  const expectedHex = signPaystackWebhookPayload(rawBody, secretKey);
  const providedBuf = Buffer.from(signature.trim().toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(providedBuf, expectedBuf);
}

export function createPaystackAdapter({
  secretKey = process.env.PAYSTACK_SECRET_KEY || '',
  fetchImpl = globalThis.fetch,
  verifyHook = null,
} = {}) {
  const isLive = typeof secretKey === 'string' && secretKey.startsWith('sk_live_');

  async function initializeTransaction({
    reference,
    email,
    amountCents,
    currency = 'ZAR',
    metadata = {},
  } = {}) {
    if (!reference || typeof reference !== 'string') {
      throw createDomainError('INVALID_REFERENCE', 'A unique payment reference is required.');
    }
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw createDomainError('INVALID_AMOUNT', 'Payment amountCents must be a positive integer.');
    }
    if (currency !== 'ZAR') {
      throw createDomainError('INVALID_CURRENCY', `Unsupported currency: ${currency}.`);
    }

    if (isLive && typeof fetchImpl === 'function') {
      const response = await fetchImpl('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reference,
          email: email || 'orders@goldengracelegacy.co.za',
          amount: amountCents,
          currency,
          metadata,
        }),
      });
      const json = await response.json();
      if (!response.ok || !json?.status) {
        throw createDomainError(
          'PAYSTACK_INITIALIZE_FAILED',
          json?.message || 'Failed to initialize Paystack transaction.'
        );
      }
      return Object.freeze({
        provider: 'paystack',
        mode: 'live',
        reference,
        amountCents,
        currency,
        authorizationUrl: json.data.authorization_url,
        accessCode: json.data.access_code,
      });
    }

    return Object.freeze({
      provider: 'paystack',
      mode: 'test_adapter',
      reference,
      amountCents,
      currency,
      authorizationUrl: `https://checkout.paystack.com/test/${encodeURIComponent(reference)}`,
      accessCode: `test_${reference}`,
    });
  }

  async function verifyTransaction(reference) {
    if (!reference || typeof reference !== 'string') {
      throw createDomainError('INVALID_REFERENCE', 'Payment reference is required.');
    }

    if (typeof verifyHook === 'function') {
      return verifyHook(reference);
    }

    if (isLive && typeof fetchImpl === 'function') {
      const response = await fetchImpl(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${secretKey}` },
        }
      );
      const json = await response.json();
      if (!response.ok || !json?.status) {
        throw createDomainError(
          'PAYSTACK_VERIFY_FAILED',
          json?.message || 'Failed to verify Paystack transaction.'
        );
      }
      return Object.freeze({
        provider: 'paystack',
        mode: 'live',
        reference,
        status: json.data.status,
        amountCents: json.data.amount,
        currency: json.data.currency,
      });
    }

    return Object.freeze({
      provider: 'paystack',
      mode: 'test_adapter',
      reference,
      status: 'pending',
      amountCents: 0,
      currency: 'ZAR',
    });
  }

  return Object.freeze({
    mode: isLive ? 'live' : 'test_adapter',
    initializeTransaction,
    verifyTransaction,
  });
}
