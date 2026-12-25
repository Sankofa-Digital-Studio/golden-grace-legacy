import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STAFF_ROLES,
  resolveEffectivePermissions,
  authorizeStaffAction,
  assertCanModifyRoleAssignment,
} from '../api/_lib/rbac.js';
import {
  redactAuditMetadata,
  createAuditEvent,
  assertAccountOwnership,
} from '../api/_lib/audit.js';

function makeStaff(roles, overrides = [], extras = {}) {
  return {
    id: 'user-staff-1',
    isStaff: true,
    isActive: true,
    aal: 'aal2',
    roles,
    overrides,
    ...extras,
  };
}

test('all 7 Blueprint staff roles enforce default allow and deny boundaries', () => {
  assert.equal(STAFF_ROLES.length, 7);

  // business_owner cannot erase audit trail or bypass payment checks
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['business_owner']), permission: 'staff.roles.manage' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['business_owner']), permission: 'audit.delete' })
      .allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['business_owner']),
      permission: 'payments.bypass_verification',
    }).allowed,
    false
  );

  // operations_manager: no role grants or refund approvals
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['operations_manager']), permission: 'stock.manage' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['operations_manager']),
      permission: 'staff.roles.manage',
    }).allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['operations_manager']),
      permission: 'refunds.approve',
    }).allowed,
    false
  );

  // finance_officer: no shipping or role changes
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['finance_officer']), permission: 'refunds.approve' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['finance_officer']), permission: 'shipments.manage' })
      .allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['finance_officer']), permission: 'staff.roles.manage' })
      .allowed,
    false
  );

  // sales_consultant: cannot mark funds received
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['sales_consultant']), permission: 'enquiries.manage' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['sales_consultant']),
      permission: 'payments.reconcile',
    }).allowed,
    false
  );

  // dispatch_officer: no payment edits or bulk customer exports
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['dispatch_officer']), permission: 'shipments.manage' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['dispatch_officer']),
      permission: 'payments.reconcile',
    }).allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['dispatch_officer']), permission: 'customers.export' })
      .allowed,
    false
  );

  // content_manager: no customer or settlement records
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['content_manager']), permission: 'content.manage' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['content_manager']), permission: 'orders.read' })
      .allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['content_manager']), permission: 'payments.read' })
      .allowed,
    false
  );

  // technical_administrator: no routine customer access or financial approval
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['technical_administrator']), permission: 'system.ops' })
      .allowed,
    true
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['technical_administrator']),
      permission: 'customers.export',
    }).allowed,
    false
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['technical_administrator']),
      permission: 'refunds.approve',
    }).allowed,
    false
  );
});

test('explicit deny override always takes precedence over role grant and allow override; expired overrides ignored', () => {
  const now = '2026-12-25T10:00:00.000Z';
  const perms = resolveEffectivePermissions({
    roles: ['operations_manager', 'unknown_role'],
    overrides: [
      { permissionCode: 'refunds.approve', effect: 'allow', expiresAt: '2026-12-26T00:00:00Z' },
      { permissionCode: 'refunds.approve', effect: 'deny', expiresAt: '2026-12-26T00:00:00Z' },
      { permissionCode: 'stock.manage', effect: 'deny', expiresAt: '2026-12-24T00:00:00Z' },
      { permissionCode: 'customers.export', effect: 'allow' },
      { permissionCode: '', effect: 'allow' },
    ],
    now: new Date(now),
  });

  assert.equal(perms.has('refunds.approve'), false);
  assert.equal(perms.has('stock.manage'), true);
  assert.equal(perms.has('customers.export'), true);
});

test('MFA aal2 requirement, account checks, and immediate mid-session revocation', () => {
  assert.equal(authorizeStaffAction({ user: null, permission: 'orders.read' }).reason, 'UNAUTHENTICATED');
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['business_owner'], [], { isActive: false }),
      permission: 'orders.read',
    }).reason,
    'ACCOUNT_INACTIVE'
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['business_owner'], [], { isStaff: false }),
      permission: 'orders.read',
    }).reason,
    'NOT_STAFF'
  );
  assert.equal(
    authorizeStaffAction({
      user: makeStaff(['business_owner'], [], { aal: 'aal1' }),
      permission: 'orders.read',
    }).reason,
    'MFA_REQUIRED'
  );
  assert.equal(
    authorizeStaffAction({ user: makeStaff(['business_owner']), permission: '' }).reason,
    'INVALID_PERMISSION'
  );

  // Mid-session revocation takes effect immediately on next request.
  const activeUser = makeStaff(['finance_officer']);
  assert.equal(authorizeStaffAction({ user: activeUser, permission: 'refunds.approve' }).allowed, true);
  activeUser.overrides = [{ permissionCode: 'refunds.approve', effect: 'deny' }];
  assert.equal(authorizeStaffAction({ user: activeUser, permission: 'refunds.approve' }).allowed, false);
});

test('last active business_owner cannot be removed or deactivated', () => {
  const singleOwner = [{ userId: 'owner-1', roleCode: 'business_owner', isActive: true, revokedAt: null }];
  assert.throws(
    () =>
      assertCanModifyRoleAssignment({
        activeAssignments: singleOwner,
        targetUserId: 'owner-1',
        targetRole: 'business_owner',
        action: 'revoke',
      }),
    (err) => err.code === 'LAST_BUSINESS_OWNER_PROTECTED'
  );

  const twoOwners = [
    { userId: 'owner-1', roleCode: 'business_owner', isActive: true, revokedAt: null },
    { userId: 'owner-2', roleCode: 'business_owner', isActive: true, revokedAt: null },
  ];
  assert.equal(
    assertCanModifyRoleAssignment({
      activeAssignments: twoOwners,
      targetUserId: 'owner-1',
      targetRole: 'business_owner',
      action: 'deactivate',
    }),
    true
  );
  assert.equal(
    assertCanModifyRoleAssignment({
      activeAssignments: singleOwner,
      targetUserId: 'staff-2',
      targetRole: 'sales_consultant',
      action: 'revoke',
    }),
    true
  );
  assert.throws(
    () => assertCanModifyRoleAssignment({}),
    (err) => err.code === 'INVALID_ROLE_ASSIGNMENT_REQUEST'
  );
});

test('audit event builder redacts secrets, freezes output, and blocks cross-account access', () => {
  const redacted = redactAuditMetadata({
    orderRef: 'GG-1001',
    password: 'secret-password',
    nested: { apiKey: 'k-123', token: 'tok-abc', items: [{ cvv: '999', sku: 'GG-500G' }] },
  });
  assert.equal(redacted.orderRef, 'GG-1001');
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.nested.apiKey, '[REDACTED]');
  assert.equal(redacted.nested.token, '[REDACTED]');
  assert.equal(redacted.nested.items[0].cvv, '[REDACTED]');
  assert.equal(redacted.nested.items[0].sku, 'GG-500G');

  const event = createAuditEvent({
    actorUserId: 'owner-1',
    actorRole: 'business_owner',
    action: 'payment.reconciled',
    entityType: 'payment',
    entityId: 'pay-1',
    requestId: 'req-1',
    metadata: { authorization: 'Bearer hidden', amountCents: 13000 },
    now: new Date('2026-12-25T12:00:00Z'),
  });
  assert.equal(Object.isFrozen(event), true);
  assert.equal(event.metadata.authorization, '[REDACTED]');
  assert.equal(event.metadata.amountCents, 13000);

  assert.throws(() => createAuditEvent({ entityType: 'order' }), (e) => e.code === 'INVALID_AUDIT_ACTION');
  assert.throws(() => createAuditEvent({ action: 'order.read' }), (e) => e.code === 'INVALID_AUDIT_ENTITY_TYPE');

  assert.equal(assertAccountOwnership({ actorUserId: 'u1', ownerUserId: 'u1' }), true);
  assert.equal(assertAccountOwnership({ actorUserId: 'admin', ownerUserId: 'u1', isPrivilegedStaff: true }), true);
  assert.throws(
    () => assertAccountOwnership({ actorUserId: 'u2', ownerUserId: 'u1' }),
    (e) => e.code === 'FORBIDDEN_CROSS_ACCOUNT_ACCESS'
  );
});
