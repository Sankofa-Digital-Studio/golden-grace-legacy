import { getDefaultCommerceService } from '../_lib/commerce-service.js';
import {
  createDomainError,
  extractRouteParamId,
  readJsonBody,
  requireMethod,
  sendError,
  sendJson,
} from '../_lib/http.js';

const STAFF_ORDER_EVENTS_PATH_RE = /^\/api\/v1\/staff\/orders\/([^/]+)\/events\/?$/;

export function createStaffOrderEventsHandler(service = getDefaultCommerceService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const orderId = extractRouteParamId(req, STAFF_ORDER_EVENTS_PATH_RE);
      if (!orderId) {
        throw createDomainError('ORDER_ID_REQUIRED', 'Order ID is required in route path.');
      }
      const { body } = await readJsonBody(req);
      const result = await service.applyStaffOrderEvent({
        orderId,
        staffUser: body?.staffUser,
        eventType: body?.eventType,
        expectedVersion: body?.expectedVersion,
        payload: body?.payload || {},
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createStaffOrderEventsHandler();
