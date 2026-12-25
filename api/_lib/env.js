const VALID_DEPLOYMENT_ENVS = new Set(['development', 'preview', 'production']);
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1']);
const VALID_DB_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

export class EnvParityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'EnvParityError';
    this.code = code;
  }
}

export function normalizeNeonHost(host) {
  return String(host || '')
    .trim()
    .toLowerCase()
    .replace(/^([^.]+)-pooler(\..+)$/, '$1$2');
}

export function parseDatabaseHost(databaseUrl, { deploymentEnv = 'production' } = {}) {
  if (!databaseUrl || typeof databaseUrl !== 'string') {
    throw new EnvParityError('MISSING_DATABASE_URL', 'DATABASE_URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new EnvParityError('INVALID_DATABASE_URL', 'DATABASE_URL must be a valid Postgres URL.');
  }

  if (!VALID_DB_PROTOCOLS.has(parsed.protocol)) {
    throw new EnvParityError(
      'INVALID_DATABASE_PROTOCOL',
      `DATABASE_URL must use postgres:// or postgresql:// (received ${parsed.protocol}).`
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new EnvParityError('MISSING_DATABASE_HOST', 'DATABASE_URL must include a hostname.');
  }

  const isLocalHost = LOCALHOST_HOSTS.has(hostname);
  const sslMode = parsed.searchParams.get('sslmode');
  if (!(deploymentEnv === 'development' && isLocalHost) && sslMode !== 'require') {
    throw new EnvParityError(
      'INSECURE_DATABASE_SSL',
      'DATABASE_URL must specify sslmode=require outside local development.'
    );
  }

  return hostname;
}

export function validateServerEnv(env = process.env) {
  const deploymentEnv = String(env?.DEPLOYMENT_ENV || '').trim().toLowerCase();
  if (!VALID_DEPLOYMENT_ENVS.has(deploymentEnv)) {
    throw new EnvParityError(
      'INVALID_DEPLOYMENT_ENV',
      'DEPLOYMENT_ENV must be one of: development, preview, production.'
    );
  }

  const canonicalOrigin = String(env?.CANONICAL_ORIGIN || '').trim();
  if (!canonicalOrigin) {
    throw new EnvParityError('MISSING_CANONICAL_ORIGIN', 'CANONICAL_ORIGIN is required.');
  }

  let parsedOrigin;
  try {
    parsedOrigin = new URL(canonicalOrigin);
  } catch {
    throw new EnvParityError('INVALID_CANONICAL_ORIGIN', 'CANONICAL_ORIGIN must be a valid URL.');
  }

  if (deploymentEnv !== 'development' && parsedOrigin.protocol !== 'https:') {
    throw new EnvParityError(
      'INSECURE_CANONICAL_ORIGIN',
      `CANONICAL_ORIGIN must use https:// in ${deploymentEnv}.`
    );
  }

  const approvedDbHost = String(env?.APPROVED_DB_HOST || '').trim().toLowerCase();
  if (!approvedDbHost) {
    throw new EnvParityError('MISSING_APPROVED_DB_HOST', 'APPROVED_DB_HOST is required.');
  }

  const databaseHost = parseDatabaseHost(env?.DATABASE_URL, { deploymentEnv });
  const normalizedApproved = normalizeNeonHost(approvedDbHost);
  if (normalizeNeonHost(databaseHost) !== normalizedApproved) {
    throw new EnvParityError(
      'DATABASE_HOST_MISMATCH',
      `DATABASE_URL host (${databaseHost}) does not match APPROVED_DB_HOST (${approvedDbHost}).`
    );
  }

  let unpooledHost = null;
  const databaseUrlUnpooled = String(env?.DATABASE_URL_UNPOOLED || '').trim();
  if (databaseUrlUnpooled) {
    unpooledHost = parseDatabaseHost(databaseUrlUnpooled, { deploymentEnv });
    if (normalizeNeonHost(unpooledHost) !== normalizedApproved) {
      throw new EnvParityError(
        'UNPOOLED_DATABASE_HOST_MISMATCH',
        `DATABASE_URL_UNPOOLED host (${unpooledHost}) does not match APPROVED_DB_HOST (${approvedDbHost}).`
      );
    }
  }

  const sensitiveServerValues = [
    env?.DATABASE_URL,
    env?.DATABASE_URL_UNPOOLED,
    env?.PAYSTACK_SECRET_KEY,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  for (const [key, value] of Object.entries(env || {})) {
    if (!key.startsWith('VITE_') || !value) continue;
    const text = String(value).trim();
    if (sensitiveServerValues.includes(text)) {
      throw new EnvParityError(
        'SERVER_SECRET_EXPOSED_IN_CLIENT_ENV',
        `Server secret or database URL must never be exposed in client variable ${key}.`
      );
    }
  }

  return Object.freeze({
    deploymentEnv,
    canonicalOrigin: parsedOrigin.origin,
    approvedDbHost,
    databaseHost,
    unpooledHost,
    hasDatabaseUrl: true,
  });
}

export function getRuntimeEnvSummary(env = process.env) {
  const deploymentEnv = String(env?.DEPLOYMENT_ENV || 'unknown').trim().toLowerCase();
  const canonicalOrigin = String(env?.CANONICAL_ORIGIN || '').trim() || null;
  const approvedDbHost = String(env?.APPROVED_DB_HOST || '').trim().toLowerCase() || null;
  let databaseHost = null;

  if (env?.DATABASE_URL) {
    try {
      databaseHost = parseDatabaseHost(env.DATABASE_URL, { deploymentEnv });
    } catch {
      databaseHost = null;
    }
  }

  return Object.freeze({
    deploymentEnv,
    canonicalOrigin,
    approvedDbHost,
    databaseHost,
    hasDatabaseUrl: Boolean(String(env?.DATABASE_URL || '').trim()),
  });
}
