export const STAFF_ROLES = Object.freeze([
  'business_owner',
  'operations_manager',
  'finance_officer',
  'sales_consultant',
  'dispatch_officer',
  'content_manager',
  'technical_administrator',
]);

export const ROLE_DEFAULT_PERMISSIONS = Object.freeze({
  business_owner: Object.freeze([
    'orders.read',
    'orders.write',
    'payments.read',
    'payments.reconcile',
    'refunds.approve',
    'stock.read',
    'stock.manage',
    'harvest.manage',
    'shipments.manage',
    'content.manage',
    'enquiries.manage',
    'staff.roles.manage',
    'audit.read',
    'customers.export',
    'system.ops',
  ]),
  operations_manager: Object.freeze([
    'orders.read',
    'orders.write',
    'payments.read',
    'stock.read',
    'stock.manage',
    'harvest.manage',
    'shipments.manage',
    'enquiries.manage',
    'audit.read',
  ]),
  finance_officer: Object.freeze([
    'orders.read',
    'payments.read',
    'payments.reconcile',
    'refunds.approve',
    'stock.read',
    'audit.read',
    'customers.export',
  ]),
  sales_consultant: Object.freeze([
    'orders.read',
    'orders.write',
    'stock.read',
    'enquiries.manage',
  ]),
  dispatch_officer: Object.freeze(['orders.read', 'stock.read', 'shipments.manage']),
  content_manager: Object.freeze(['content.manage']),
  technical_administrator: Object.freeze(['audit.read', 'system.ops']),
});

function isOverrideActive(override, nowMs) {
  if (!override || !override.permissionCode) return false;
  if (!override.expiresAt) return true;
  const expiresMs = Date.parse(override.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

export function resolveEffectivePermissions({
  roles = [],
  overrides = [],
  now = new Date().toISOString(),
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const effective = new Set();

  for (const role of roles) {
    const perms = ROLE_DEFAULT_PERMISSIONS[role];
    if (perms) {
      for (const perm of perms) {
        effective.add(perm);
      }
    }
  }

  const activeAllows = new Set();
  const activeDenies = new Set();

  for (const override of overrides) {
    if (!isOverrideActive(override, nowMs)) continue;
    if (override.effect === 'allow') {
      activeAllows.add(override.permissionCode);
    } else if (override.effect === 'deny') {
      activeDenies.add(override.permissionCode);
    }
  }

  for (const perm of activeAllows) {
    effective.add(perm);
  }

  // Explicit deny ALWAYS takes precedence over role grants and allow overrides.
  for (const perm of activeDenies) {
    effective.delete(perm);
  }

  return effective;
}

export function authorizeStaffAction({ user, permission, now = new Date().toISOString() } = {}) {
  if (!user || !user.id) {
    return { allowed: false, reason: 'UNAUTHENTICATED', effectivePermissions: [] };
  }

  if (user.isActive !== true) {
    return { allowed: false, reason: 'ACCOUNT_INACTIVE', effectivePermissions: [] };
  }

  if (user.isStaff !== true) {
    return { allowed: false, reason: 'NOT_STAFF', effectivePermissions: [] };
  }

  if (user.aal !== 'aal2') {
    return { allowed: false, reason: 'MFA_REQUIRED', effectivePermissions: [] };
  }

  if (!permission || typeof permission !== 'string') {
    return { allowed: false, reason: 'INVALID_PERMISSION', effectivePermissions: [] };
  }

  const activeRoles = Array.isArray(user.roles) ? user.roles : [];
  const activeOverrides = Array.isArray(user.overrides) ? user.overrides : [];
  const effectiveSet = resolveEffectivePermissions({
    roles: activeRoles,
    overrides: activeOverrides,
    now,
  });
  const effectivePermissions = [...effectiveSet].sort();

  if (!effectiveSet.has(permission)) {
    return { allowed: false, reason: 'PERMISSION_DENIED', effectivePermissions };
  }

  return { allowed: true, reason: 'ALLOWED', effectivePermissions };
}

export function assertCanModifyRoleAssignment({
  activeAssignments = [],
  targetUserId,
  targetRole,
  action,
} = {}) {
  if (!targetUserId || !targetRole) {
    const err = new Error('targetUserId and targetRole are required.');
    err.code = 'INVALID_ROLE_ASSIGNMENT_REQUEST';
    throw err;
  }

  const isRemovingOwner =
    targetRole === 'business_owner' && (action === 'revoke' || action === 'deactivate' || action === 'delete');

  if (!isRemovingOwner) {
    return true;
  }

  const activeOwners = activeAssignments.filter(
    (row) => row.roleCode === 'business_owner' && row.isActive === true && !row.revokedAt
  );
  const targetIsActiveOwner = activeOwners.some((row) => row.userId === targetUserId);
  const remainingOwners = targetIsActiveOwner ? activeOwners.length - 1 : activeOwners.length;

  if (remainingOwners < 1) {
    const err = new Error('Cannot remove or deactivate the last active business_owner.');
    err.code = 'LAST_BUSINESS_OWNER_PROTECTED';
    throw err;
  }

  return true;
}
