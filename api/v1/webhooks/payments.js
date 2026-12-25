import { getDefaultCommerceService } from '../../_lib/commerce-service.js';
import { readJsonBody, requireMethod, sendError, sendJson } from '../../_lib/http.js';

export function createPaymentWebhookHandler(
  service = getDefaultCommerceService(),
  secretKeyProvider = () => process.env.PAYSTACK_SECRET_KEY || ''
) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { rawBody } = await readJsonBody(req);
      const signature =
        req?.headers?.['x-paystack-signature'] || req?.headers?.['X-Paystack-Signature'] || '';
      const result = await service.processPaymentWebhook({
        rawBody,
        signature: Array.isArray(signature) ? signature[0] : String(signature),
        secretKey: secretKeyProvider(),
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createPaymentWebhookHandler();
