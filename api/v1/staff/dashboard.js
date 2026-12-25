import { getDefaultOpsService } from '../../_lib/ops-service.js';
import { readJsonBody, requireMethod, sendError, sendJson } from '../../_lib/http.js';

export function createStaffDashboardHandler(opsService = getDefaultOpsService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { body } = await readJsonBody(req);
      const moduleView = opsService.getModuleView({
        moduleName: body?.moduleName,
        staffUser: body?.staffUser,
        orders: body?.orders || [],
        payments: body?.payments || [],
        stockItems: body?.stockItems || [],
        enquiries: body?.enquiries || [],
      });
      return sendJson(res, 200, { ok: true, view: moduleView });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createStaffDashboardHandler();
