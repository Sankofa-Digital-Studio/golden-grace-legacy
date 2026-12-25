import { getDefaultCustomerService } from '../../_lib/customer-service.js';
import { requireMethod, sendError, sendJson } from '../../_lib/http.js';

export function createMyOrdersHandler(
  customerService = getDefaultCustomerService(),
  ordersProvider = () => []
) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['GET'])) return;
    try {
      const userId = req?.headers?.['x-authenticated-user-id'] || req?.query?.userId || null;
      const page = req?.query?.page ?? 1;
      const pageSize = req?.query?.pageSize ?? 20;
      const result = customerService.listMyOrders({
        userId: userId ? String(userId).trim() : null,
        orders: ordersProvider(),
        page,
        pageSize,
      });
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createMyOrdersHandler();
