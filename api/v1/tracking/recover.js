import { getDefaultCustomerService } from '../../_lib/customer-service.js';
import { getDefaultCommerceService } from '../../_lib/commerce-service.js';
import { readJsonBody, requireMethod, sendError, sendJson } from '../../_lib/http.js';

export function createTrackingRecoverHandler(
  customerService = getDefaultCustomerService(),
  commerceService = getDefaultCommerceService()
) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { body } = await readJsonBody(req);
      const findOrderByRef = (ref) => {
        if (!ref) return null;
        return typeof commerceService.findOrderByReference === 'function'
          ? commerceService.findOrderByReference(ref)
          : null;
      };
      const result = customerService.requestTrackingRecovery({
        orderReference: body?.orderReference,
        email: body?.email,
        findOrderByRef,
      });
      // Always return identical public acknowledgement to avoid enumeration.
      return sendJson(res, 202, {
        ok: true,
        accepted: result.accepted,
        message: result.message,
      });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createTrackingRecoverHandler();
