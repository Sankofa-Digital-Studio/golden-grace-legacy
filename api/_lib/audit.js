import { randomUUID } from 'node:crypto';

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|cookie|api[-_]?key|rawtoken|card[-_]?number|cvv|id[-_]?number/i;

export function redactAuditMetadata(value) {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => redactAuditMetadata(entry)));
  }

  if (value && typeof value === 'object') {
    const output = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactAuditMetadata(entry);
      }
    }
    return Object.freeze(output);
  }

  return value;
}

export function createAuditEvent({
  actorUserId = null,
  actorRole = null,
  action,
  entityType,
  entityId = null,
  requestId = null,
  metadata = {},
  now = new Date().toISOString(),
} = {}) {
  if (!action || typeof action !== 'string' || !action.trim()) {
    const err = new Error('Audit event action is required.');
    err.code = 'INVALID_AUDIT_ACTION';
    throw err;
  }

  if (!entityType || typeof entityType !== 'string' || !entityType.trim()) {
    const err = new Error('Audit event entityType is required.');
    err.code = 'INVALID_AUDIT_ENTITY_TYPE';
    throw err;
  }

  const timestamp = now instanceof Date ? now.toISOString() : new Date(now).toISOString();

  return Object.freeze({
    id: randomUUID(),
    actorUserId,
    actorRole,
    action: action.trim(),
    entityType: entityType.trim(),
    entityId: entityId ? String(entityId) : null,
    requestId: requestId ? String(requestId) : null,
    metadata: redactAuditMetadata(metadata),
    createdAt: timestamp,
  });
}

export function assertAccountOwnership({
  actorUserId,
  ownerUserId,
  isPrivilegedStaff = false,
} = {}) {
  if (isPrivilegedStaff === true) {
    return true;
  }

  if (!actorUserId || !ownerUserId || actorUserId !== ownerUserId) {
    const err = new Error('Cross-account access denied.');
    err.code = 'FORBIDDEN_CROSS_ACCOUNT_ACCESS';
    throw err;
  }

  return true;
}
