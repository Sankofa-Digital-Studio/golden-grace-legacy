import { getDefaultCommerceService } from '../_lib/commerce-service.js';
import { readJsonBody, requireMethod, sendError, sendJson } from '../_lib/http.js';

export function createOrdersHandler(service = getDefaultCommerceService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { body } = await readJsonBody(req);
      const result = await service.createOrder({
        quoteId: body?.quoteId,
        checkoutKey: body?.checkoutKey || req?.headers?.['idempotency-key'],
        delivery: body?.delivery,
        route: body?.route || 'online',
        userId: body?.userId ?? null,
      });
      return sendJson(res, result.idempotentReplay ? 200 : 201, { ok: true, ...result });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createOrdersHandler();
