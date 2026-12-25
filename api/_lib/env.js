const VALID_DEPLOYMENT_ENVS = new Set(['development', 'preview', 'production']);
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1']);
const SUPABASE_HOST_RE = /^([a-z0-9-]+)\.supabase\.co$/i;

export class EnvParityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'EnvParityError';
    this.code = code;
  }
}

export function extractSupabaseProjectRef(supabaseUrl, { deploymentEnv = 'production' } = {}) {
  if (!supabaseUrl || typeof supabaseUrl !== 'string') {
    throw new EnvParityError('MISSING_SUPABASE_URL', 'SUPABASE_URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(supabaseUrl);
  } catch {
    throw new EnvParityError('INVALID_SUPABASE_URL', `Invalid Supabase URL: ${supabaseUrl}`);
  }

  const isLocalHost = LOCALHOST_HOSTS.has(parsed.hostname.toLowerCase());
  const allowHttp = deploymentEnv === 'development' && isLocalHost;
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new EnvParityError(
      'INSECURE_SUPABASE_URL',
      `Supabase URL must use https:// outside local development (received ${parsed.protocol}).`
    );
  }

  if (allowHttp && isLocalHost) {
    return 'local';
  }

  const match = SUPABASE_HOST_RE.exec(parsed.hostname);
  if (!match) {
    throw new EnvParityError(
      'UNRECOGNIZED_SUPABASE_HOST',
      `Expected <project-ref>.supabase.co host, received ${parsed.hostname}.`
    );
  }

  return match[1].toLowerCase();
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

  const approvedRef = String(env?.APPROVED_SUPABASE_PROJECT_REF || '').trim().toLowerCase();
  if (!approvedRef) {
    throw new EnvParityError(
      'MISSING_APPROVED_PROJECT_REF',
      'APPROVED_SUPABASE_PROJECT_REF is required.'
    );
  }

  const supabaseProjectRef = extractSupabaseProjectRef(env?.SUPABASE_URL, { deploymentEnv });
  if (supabaseProjectRef !== approvedRef) {
    throw new EnvParityError(
      'SUPABASE_PROJECT_REF_MISMATCH',
      `SUPABASE_URL ref (${supabaseProjectRef}) does not match APPROVED_SUPABASE_PROJECT_REF (${approvedRef}).`
    );
  }

  const serverSecret = String(env?.SUPABASE_SECRET_KEY || '').trim();
  if (!serverSecret) {
    throw new EnvParityError('MISSING_SUPABASE_SECRET_KEY', 'SUPABASE_SECRET_KEY is required.');
  }

  const viteSupabaseUrl = String(env?.VITE_SUPABASE_URL || '').trim();
  if (viteSupabaseUrl) {
    const clientRef = extractSupabaseProjectRef(viteSupabaseUrl, { deploymentEnv });
    if (clientRef !== approvedRef) {
      throw new EnvParityError(
        'VITE_SUPABASE_PROJECT_REF_MISMATCH',
        `VITE_SUPABASE_URL ref (${clientRef}) does not match APPROVED_SUPABASE_PROJECT_REF (${approvedRef}).`
      );
    }
  }

  for (const [key, value] of Object.entries(env || {})) {
    if (key.startsWith('VITE_') && value && String(value).trim() === serverSecret) {
      throw new EnvParityError(
        'SERVER_SECRET_EXPOSED_IN_CLIENT_ENV',
        `Server secret must never be exposed in client variable ${key}.`
      );
    }
  }

  return Object.freeze({
    deploymentEnv,
    canonicalOrigin: parsedOrigin.origin,
    approvedRef,
    supabaseProjectRef,
    hasServerSecret: true,
  });
}

export function getRuntimeEnvSummary(env = process.env) {
  const deploymentEnv = String(env?.DEPLOYMENT_ENV || 'unknown').trim().toLowerCase();
  const canonicalOrigin = String(env?.CANONICAL_ORIGIN || '').trim() || null;
  const approvedRef = String(env?.APPROVED_SUPABASE_PROJECT_REF || '').trim().toLowerCase() || null;
  let supabaseProjectRef = null;
  if (env?.SUPABASE_URL) {
    try {
      supabaseProjectRef = extractSupabaseProjectRef(env.SUPABASE_URL, { deploymentEnv });
    } catch {
      supabaseProjectRef = null;
    }
  }

  return Object.freeze({
    deploymentEnv,
    canonicalOrigin,
    approvedRef,
    supabaseProjectRef,
    hasServerSecret: Boolean(String(env?.SUPABASE_SECRET_KEY || '').trim()),
  });
}
