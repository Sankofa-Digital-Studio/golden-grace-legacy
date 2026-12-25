import { getDefaultCommerceService } from '../_lib/commerce-service.js';
import {
  createDomainError,
  extractRouteParamId,
  readJsonBody,
  requireMethod,
  sendError,
  sendJson,
} from '../_lib/http.js';

const ORDER_PAYMENT_PATH_RE = /^\/api\/v1\/orders\/([^/]+)\/payment\/?$/;

export function createOrdersPaymentHandler(service = getDefaultCommerceService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const orderId = extractRouteParamId(req, ORDER_PAYMENT_PATH_RE);
      if (!orderId) {
        throw createDomainError('ORDER_ID_REQUIRED', 'Order ID is required in route path.');
      }
      const { body } = await readJsonBody(req);
      const result = await service.createPaymentAttempt({
        orderId,
        actorUserId: body?.actorUserId ?? null,
        isPrivilegedStaff: body?.isPrivilegedStaff === true,
      });
      return sendJson(res, result.reused ? 200 : 201, { ok: true, ...result });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createOrdersPaymentHandler();
