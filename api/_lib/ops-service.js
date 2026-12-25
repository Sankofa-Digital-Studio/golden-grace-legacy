import { randomUUID } from 'node:crypto';
import { authorizeStaffAction, assertCanModifyRoleAssignment } from './rbac.js';
import { createAuditEvent } from './audit.js';
import { createDomainError } from './http.js';

export const DASHBOARD_MODULES = Object.freeze([
  'overview',
  'orders',
  'inventory',
  'products',
  'customers',
  'deliveries',
  'finance',
  'content',
  'reports',
  'settings',
]);

export const MODULE_REQUIRED_PERMISSION = Object.freeze({
  overview: 'orders.read',
  orders: 'orders.read',
  inventory: 'stock.read',
  products: 'content.manage',
  customers: 'enquiries.manage',
  deliveries: 'shipments.manage',
  finance: 'payments.read',
  content: 'content.manage',
  reports: 'audit.read',
  settings: 'staff.roles.manage',
});

export function formatSastDate(utcIso) {
  const date = new Date(utcIso);
  const sast = new Date(date.getTime() + 2 * 60 * 60 * 1000);
  return sast.toISOString().slice(0, 10);
}

export function createOpsService({ nowFn = () => new Date().toISOString() } = {}) {
  const contentRevisions = new Map();
  const deliveryPolicy = {
    freeThresholdCents: 50000,
    standardCourierFeeCents: 7500,
    holdMinutes: 15,
  };
  const roleAssignments = [
    { userId: 'owner-1', roleCode: 'business_owner', isActive: true, revokedAt: null },
  ];
  const auditEvents = [];

  function resolveNow(now) {
    const val = now ?? nowFn();
    return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
  }

  function requireModuleAccess(staffUser, moduleName, overridePerm, nowIso) {
    if (!DASHBOARD_MODULES.includes(moduleName)) {
      throw createDomainError('UNKNOWN_DASHBOARD_MODULE', `Unknown dashboard module: ${moduleName}.`);
    }
    const permission = overridePerm || MODULE_REQUIRED_PERMISSION[moduleName];
    const check = authorizeStaffAction({ user: staffUser, permission, now: nowIso });
    if (!check.allowed) {
      throw createDomainError(
        check.reason,
        `Access denied for module ${moduleName} (${permission}): ${check.reason}.`
      );
    }
    return check;
  }

  function getModuleView({ moduleName, staffUser, orders = [], payments = [], stockItems = [], enquiries = [], now } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, moduleName, null, nowIso);

    if (moduleName === 'overview') {
      const settledSalesCents = payments
        .filter((p) => p.capturedCents > 0)
        .reduce((sum, p) => sum + p.capturedCents, 0);
      const pendingOrders = orders.filter((o) => o.status === 'pending_payment').length;
      const toPackOrders = orders.filter((o) => o.status === 'paid').length;
      return Object.freeze({ module: moduleName, settledSalesCents, pendingOrders, toPackOrders });
    }
    if (moduleName === 'orders') {
      return Object.freeze({ module: moduleName, count: orders.length, orders: Object.freeze([...orders]) });
    }
    if (moduleName === 'inventory') {
      return Object.freeze({ module: moduleName, stockItems: Object.freeze([...stockItems]) });
    }
    if (moduleName === 'products') {
      return Object.freeze({ module: moduleName, editScope: 'new_quotes_only' });
    }
    if (moduleName === 'customers') {
      return Object.freeze({ module: moduleName, enquiries: Object.freeze([...enquiries]) });
    }
    if (moduleName === 'deliveries') {
      return Object.freeze({
        module: moduleName,
        shipmentsReady: orders.filter((o) => o.status === 'paid').length,
        dispatched: orders.filter((o) => o.status === 'dispatched').length,
      });
    }
    if (moduleName === 'finance') {
      const settledCents = payments.reduce((sum, p) => sum + (p.capturedCents || 0), 0);
      return Object.freeze({ module: moduleName, settledCents, paymentCount: payments.length });
    }
    if (moduleName === 'content') {
      return Object.freeze({
        module: moduleName,
        keys: Object.freeze([...contentRevisions.keys()]),
      });
    }
    if (moduleName === 'reports') {
      const rows = orders.map((o) => ({
        orderReference: o.orderReference,
        sastDate: formatSastDate(o.createdAt || nowIso),
        status: o.status,
        totalCents: o.totalCents,
      }));
      return Object.freeze({ module: moduleName, timezone: 'Africa/Johannesburg', rows: Object.freeze(rows) });
    }
    return Object.freeze({
      module: 'settings',
      deliveryPolicy: Object.freeze({ ...deliveryPolicy }),
      activeRoleCount: roleAssignments.filter((r) => r.isActive && !r.revokedAt).length,
    });
  }

  function publishContentRevision({ staffUser, contentKey, title, body, now } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, 'content', 'content.manage', nowIso);
    const list = contentRevisions.get(contentKey) || [];
    const revision = Object.freeze({
      id: randomUUID(),
      version: list.length + 1,
      contentKey,
      title,
      body,
      publishedBy: staffUser.id,
      publishedAt: nowIso,
    });
    list.push(revision);
    contentRevisions.set(contentKey, list);
    auditEvents.push(
      createAuditEvent({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'content.published',
        entityType: 'content_version',
        entityId: revision.id,
        metadata: { contentKey, version: revision.version },
        now: nowIso,
      })
    );
    return revision;
  }

  function restoreContentRevision({ staffUser, contentKey, targetVersion, now } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, 'content', 'content.manage', nowIso);
    const list = contentRevisions.get(contentKey) || [];
    const prior = list.find((r) => r.version === targetVersion);
    if (!prior) {
      throw createDomainError('CONTENT_REVISION_NOT_FOUND', `Version ${targetVersion} not found for ${contentKey}.`);
    }
    return publishContentRevision({
      staffUser,
      contentKey,
      title: prior.title,
      body: prior.body,
      now: nowIso,
    });
  }

  function updateDeliveryPolicy({ staffUser, freeThresholdCents, standardCourierFeeCents, holdMinutes, reason, now } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, 'settings', 'staff.roles.manage', nowIso);
    const prior = { ...deliveryPolicy };
    if (Number.isInteger(freeThresholdCents) && freeThresholdCents >= 0) {
      deliveryPolicy.freeThresholdCents = freeThresholdCents;
    }
    if (Number.isInteger(standardCourierFeeCents) && standardCourierFeeCents >= 0) {
      deliveryPolicy.standardCourierFeeCents = standardCourierFeeCents;
    }
    if (Number.isInteger(holdMinutes) && holdMinutes > 0) {
      deliveryPolicy.holdMinutes = holdMinutes;
    }
    auditEvents.push(
      createAuditEvent({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: 'settings.delivery_policy_updated',
        entityType: 'delivery_policy',
        entityId: 'global',
        metadata: { prior, next: { ...deliveryPolicy }, reason: reason || '' },
        now: nowIso,
      })
    );
    return Object.freeze({ ...deliveryPolicy });
  }

  function modifyRoleAssignment({ staffUser, targetUserId, targetRole, action, now } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, 'settings', 'staff.roles.manage', nowIso);
    assertCanModifyRoleAssignment({
      activeAssignments: roleAssignments,
      targetUserId,
      targetRole,
      action,
    });
    if (action === 'assign') {
      roleAssignments.push({ userId: targetUserId, roleCode: targetRole, isActive: true, revokedAt: null });
    } else {
      for (const row of roleAssignments) {
        if (row.userId === targetUserId && row.roleCode === targetRole && row.isActive) {
          row.isActive = false;
          row.revokedAt = nowIso;
        }
      }
    }
    auditEvents.push(
      createAuditEvent({
        actorUserId: staffUser.id,
        actorRole: staffUser.roles?.[0] || 'staff',
        action: `staff.role_${action}`,
        entityType: 'staff_role_assignment',
        entityId: `${targetUserId}:${targetRole}`,
        metadata: { targetUserId, targetRole, action },
        now: nowIso,
      })
    );
    return Object.freeze({ ok: true, targetUserId, targetRole, action });
  }

  function getDailyCloseReport({
    staffUser,
    payments = [],
    refunds = [],
    providerFeesCents = 0,
    discrepancies = [],
    now,
  } = {}) {
    const nowIso = resolveNow(now);
    requireModuleAccess(staffUser, 'finance', 'payments.read', nowIso);
    const grossSettledCents = payments.reduce((sum, p) => sum + (p.capturedCents || 0), 0);
    const refundedCents = refunds.reduce((sum, r) => sum + (r.amountCents || 0), 0);
    const netReceiptsCents = grossSettledCents - refundedCents - providerFeesCents;
    return Object.freeze({
      dateSast: formatSastDate(nowIso),
      grossSettledCents,
      refundedCents,
      providerFeesCents,
      netReceiptsCents,
      unassignedDiscrepancies: discrepancies.filter((d) => !d.owner).length,
      discrepancies: Object.freeze([...discrepancies]),
    });
  }

  return {
    getModuleView,
    publishContentRevision,
    restoreContentRevision,
    updateDeliveryPolicy,
    modifyRoleAssignment,
    getDailyCloseReport,
    getAuditEvents: () => Object.freeze([...auditEvents]),
    getDeliveryPolicy: () => Object.freeze({ ...deliveryPolicy }),
  };
}

let defaultOpsService = null;
export function getDefaultOpsService() {
  if (!defaultOpsService) {
    defaultOpsService = createOpsService();
  }
  return defaultOpsService;
}
