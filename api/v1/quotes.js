import { getDefaultCommerceService } from '../_lib/commerce-service.js';
import { readJsonBody, requireMethod, sendError, sendJson } from '../_lib/http.js';

export function createQuotesHandler(service = getDefaultCommerceService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { body } = await readJsonBody(req);
      const quote = service.createQuote({
        lines: body?.lines,
        userId: body?.userId ?? null,
        clientExpectedUnitPrices: body?.clientExpectedUnitPrices || {},
      });
      return sendJson(res, 201, { ok: true, quote });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createQuotesHandler();
