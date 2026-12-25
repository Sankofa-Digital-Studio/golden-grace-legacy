import { getDefaultHarvestService } from '../../_lib/harvest-service.js';
import { authorizeStaffAction } from '../../_lib/rbac.js';
import {
  createDomainError,
  readJsonBody,
  requireMethod,
  sendError,
  sendJson,
} from '../../_lib/http.js';

export function createPackingRunsHandler(harvestService = getDefaultHarvestService()) {
  return async function handler(req, res) {
    if (!requireMethod(req, res, ['POST'])) return;
    try {
      const { body } = await readJsonBody(req);
      const authCheck = authorizeStaffAction({
        user: body?.staffUser,
        permission: 'harvest.manage',
      });
      if (!authCheck.allowed) {
        throw createDomainError(
          authCheck.reason,
          `Staff action denied (harvest.manage): ${authCheck.reason}.`
        );
      }
      const run = harvestService.commitPackRun({
        runCode: body?.runCode,
        inputs: body?.inputs || [],
        outputs: body?.outputs || [],
        residualGrams: body?.residualGrams ?? 0,
        loggedLossGrams: body?.loggedLossGrams ?? 0,
        operatorUserId: body?.staffUser?.id || null,
      });
      return sendJson(res, 201, { ok: true, packRun: run });
    } catch (err) {
      return sendError(res, err);
    }
  };
}

export default createPackingRunsHandler();
