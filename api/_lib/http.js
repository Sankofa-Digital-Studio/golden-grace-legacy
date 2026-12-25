const ERROR_STATUS_MAP = Object.freeze({
  INVALID_JSON_BODY: 400,
  EMPTY_BASKET: 400,
  ENQUIRY_ONLY_ITEM: 400,
  UNKNOWN_SKU: 400,
  INVALID_QUANTITY: 400,
  INVALID_ROUTE: 400,
  INVALID_CHECKOUT_KEY: 400,
  INVALID_DELIVERY_ADDRESS: 400,
  INVALID_EVENT_TYPE: 400,
  INVALID_AMOUNT: 400,
  INVALID_CURRENCY: 400,
  INVALID_REFERENCE: 400,
  BANK_REFERENCE_REQUIRED: 400,
  REFUND_REASON_REQUIRED: 400,
  COURIER_DETAILS_REQUIRED: 400,
  SCREENSHOT_ONLY_INSUFFICIENT: 400,
  QUOTE_REQUIRED: 400,
  ORDER_ID_REQUIRED: 400,
  INVALID_WEBHOOK_PAYLOAD: 400,
  UNAUTHENTICATED: 401,
  INVALID_WEBHOOK_SIGNATURE: 401,
  ACCOUNT_INACTIVE: 403,
  NOT_STAFF: 403,
  MFA_REQUIRED: 403,
  PERMISSION_DENIED: 403,
  FORBIDDEN_CROSS_ACCOUNT_ACCESS: 403,
  QUOTE_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  STOCK_ITEM_NOT_FOUND: 404,
  RESERVATION_NOT_FOUND: 404,
  ALLOCATION_NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  QUOTE_EXPIRED: 409,
  RESERVATION_EXPIRED: 409,
  ORDER_NOT_PAYABLE: 409,
  STALE_ORDER_VERSION: 409,
  UNPAID_ORDER_DISPATCH_BLOCKED: 409,
  DUPLICATE_BANK_REFERENCE: 409,
  INSUFFICIENT_AVAILABLE_STOCK: 409,
  STOCK_QUARANTINED: 409,
  ORDER_NOT_CANCELLABLE: 409,
  REFUND_EXCEEDS_CAPTURED_AMOUNT: 422,
  SETTLEMENT_AMOUNT_MISMATCH: 422,
  PAYMENT_AMOUNT_MISMATCH: 422,
  PAYMENT_NOT_CAPTURED: 422,
  INVALID_GUEST_LINK_REQUEST: 400,
  GUEST_LINK_INVALID_OR_EXPIRED: 401,
  INVALID_RECOVERY_CODE: 401,
  RECOVERY_CODE_EXPIRED: 401,
  RECOVERY_MAX_ATTEMPTS_EXCEEDED: 429,
  OWNERSHIP_PROOF_REQUIRED: 403,
  INVOICE_TOKEN_INVALID_OR_EXPIRED: 401,
  UNKNOWN_DASHBOARD_MODULE: 404,
  CONTENT_REVISION_NOT_FOUND: 404,
  LAST_BUSINESS_OWNER_PROTECTED: 409,
  INVALID_APIARY: 400,
  APIARY_NOT_FOUND: 404,
  INVALID_LOT_WEIGHT: 400,
  LOT_NOT_FOUND: 404,
  LOT_NOT_APPROVED: 409,
  INSUFFICIENT_BULK_LOT: 409,
  INSUFFICIENT_PACKAGING: 409,
  INVALID_PACK_RUN: 400,
  BATCH_NOT_FOUND: 404,
  MASS_BALANCE_MISMATCH: 422,
  INVALID_MASS_BALANCE_VALUE: 400,
});

export function createDomainError(code, message, details) {
  const err = new Error(message);
  err.code = code;
  if (details !== undefined) {
    err.details = details;
  }
  return err;
}

export function mapErrorToStatus(code) {
  return ERROR_STATUS_MAP[code] || 500;
}

export function sendJson(res, statusCode, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(statusCode).json(payload);
}

export function sendError(res, err) {
  const code = typeof err?.code === 'string' ? err.code : 'INTERNAL_SERVER_ERROR';
  const status = mapErrorToStatus(code);
  const message =
    status >= 500 ? 'An unexpected server error occurred.' : String(err?.message || code);
  const payload = { error: message, code };
  if (status < 500 && err?.details !== undefined) {
    payload.details = err.details;
  }
  return sendJson(res, status, payload);
}

export function requireMethod(req, res, allowedMethods = ['POST']) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (!allowedMethods.includes(method)) {
    res.setHeader('Allow', allowedMethods.join(', '));
    sendJson(res, 405, {
      error: `Method ${method} Not Allowed`,
      code: 'METHOD_NOT_ALLOWED',
      allowed: allowedMethods,
    });
    return false;
  }
  return true;
}

export async function readJsonBody(req) {
  if (req?.rawBody !== undefined && req?.body && typeof req.body === 'object') {
    const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody.toString('utf8') : String(req.rawBody);
    return { rawBody, body: req.body };
  }

  if (req?.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) {
      const rawBody = req.body.toString('utf8');
      return parseRawJson(rawBody);
    }
    if (typeof req.body === 'string') {
      return parseRawJson(req.body);
    }
    if (typeof req.body === 'object') {
      return { rawBody: JSON.stringify(req.body), body: req.body };
    }
  }

  const chunks = [];
  if (req && typeof req[Symbol.asyncIterator] === 'function') {
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const rawBody = Buffer.concat(chunks).toString('utf8');
  return parseRawJson(rawBody);
}

function parseRawJson(rawBody) {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) {
    return { rawBody: '', body: {} };
  }
  try {
    return { rawBody, body: JSON.parse(trimmed) };
  } catch {
    throw createDomainError('INVALID_JSON_BODY', 'Request body must be valid JSON.');
  }
}

export function extractRouteParamId(req, pattern) {
  const queryId = req?.query?.id;
  if (queryId) {
    return Array.isArray(queryId) ? String(queryId[0]).trim() : String(queryId).trim();
  }
  const rawPath = req?.headers?.['x-vercel-original-path'] || req?.url || '';
  const pathOnly = String(Array.isArray(rawPath) ? rawPath[0] : rawPath).split('?')[0];
  const match = pattern.exec(pathOnly);
  return match ? decodeURIComponent(match[1]) : '';
}
