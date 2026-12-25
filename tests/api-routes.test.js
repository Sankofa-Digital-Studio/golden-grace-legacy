import test from 'node:test';
import assert from 'node:assert/strict';

import healthHandler from '../api/v1/health.js';
import notFoundHandler from '../api/not-found.js';
import {
  EnvParityError,
  extractSupabaseProjectRef,
  validateServerEnv,
  getRuntimeEnvSummary,
} from '../api/_lib/env.js';

function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(key, value) {
      headers[key.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('GET /api/v1/health returns HTTP 200 JSON { ok: true } with no-store', () => {
  const res = createMockRes();
  healthHandler({ url: '/api/v1/health' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.body.ok, true);
});

test('unknown /api/* route returns HTTP 404 JSON instead of HTML', () => {
  const res = createMockRes();
  notFoundHandler({ url: '/api/v1/nonexistent' }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.body.code, 'API_ROUTE_NOT_FOUND');
  assert.equal(res.body.path, '/api/v1/nonexistent');
});

test('api/not-found preserves x-vercel-original-path header and handles array/empty paths', () => {
  const resHeader = createMockRes();
  notFoundHandler(
    { url: '/api/not-found', headers: { 'x-vercel-original-path': '/api/v1/orders/missing' } },
    resHeader
  );
  assert.equal(resHeader.body.path, '/api/v1/orders/missing');

  const resArray = createMockRes();
  notFoundHandler(
    { url: '/api/not-found', headers: { 'x-vercel-original-path': ['/api/v1/a', '/api/v1/b'] } },
    resArray
  );
  assert.equal(resArray.body.path, '/api/v1/a');

  const resEmpty = createMockRes();
  notFoundHandler({}, resEmpty);
  assert.equal(resEmpty.body.path, '/api');
});

test('extractSupabaseProjectRef parses valid URLs and rejects invalid or insecure hosts', () => {
  assert.equal(extractSupabaseProjectRef('https://devref123.supabase.co'), 'devref123');
  assert.equal(
    extractSupabaseProjectRef('http://127.0.0.1:54321', { deploymentEnv: 'development' }),
    'local'
  );

  assert.throws(
    () => extractSupabaseProjectRef(''),
    (err) => err instanceof EnvParityError && err.code === 'MISSING_SUPABASE_URL'
  );
  assert.throws(
    () => extractSupabaseProjectRef('not-a-url'),
    (err) => err instanceof EnvParityError && err.code === 'INVALID_SUPABASE_URL'
  );
  assert.throws(
    () => extractSupabaseProjectRef('http://devref123.supabase.co', { deploymentEnv: 'preview' }),
    (err) => err instanceof EnvParityError && err.code === 'INSECURE_SUPABASE_URL'
  );
  assert.throws(
    () => extractSupabaseProjectRef('https://evil.example.com'),
    (err) => err instanceof EnvParityError && err.code === 'UNRECOGNIZED_SUPABASE_HOST'
  );
});

test('validateServerEnv enforces project ref parity, HTTPS origin, and secret isolation', () => {
  const validEnv = {
    DEPLOYMENT_ENV: 'preview',
    CANONICAL_ORIGIN: 'https://goldengracelegacy.co.za',
    APPROVED_SUPABASE_PROJECT_REF: 'previewref',
    SUPABASE_URL: 'https://previewref.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_fixture_server_only_value',
    VITE_SUPABASE_URL: 'https://previewref.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture_value',
  };

  const result = validateServerEnv(validEnv);
  assert.equal(result.deploymentEnv, 'preview');
  assert.equal(result.supabaseProjectRef, 'previewref');
  assert.equal(result.hasServerSecret, true);

  assert.throws(
    () => validateServerEnv({ ...validEnv, DEPLOYMENT_ENV: 'staging' }),
    (err) => err.code === 'INVALID_DEPLOYMENT_ENV'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, CANONICAL_ORIGIN: '' }),
    (err) => err.code === 'MISSING_CANONICAL_ORIGIN'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, CANONICAL_ORIGIN: 'bad-origin' }),
    (err) => err.code === 'INVALID_CANONICAL_ORIGIN'
  );
  assert.throws(
    () =>
      validateServerEnv({
        ...validEnv,
        DEPLOYMENT_ENV: 'production',
        CANONICAL_ORIGIN: 'http://goldengracelegacy.co.za',
      }),
    (err) => err.code === 'INSECURE_CANONICAL_ORIGIN'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, APPROVED_SUPABASE_PROJECT_REF: '' }),
    (err) => err.code === 'MISSING_APPROVED_PROJECT_REF'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, SUPABASE_URL: 'https://prodref.supabase.co' }),
    (err) => err.code === 'SUPABASE_PROJECT_REF_MISMATCH'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, SUPABASE_SECRET_KEY: '' }),
    (err) => err.code === 'MISSING_SUPABASE_SECRET_KEY'
  );
  assert.throws(
    () => validateServerEnv({ ...validEnv, VITE_SUPABASE_URL: 'https://otherref.supabase.co' }),
    (err) => err.code === 'VITE_SUPABASE_PROJECT_REF_MISMATCH'
  );
  assert.throws(
    () =>
      validateServerEnv({
        ...validEnv,
        VITE_SUPABASE_PUBLISHABLE_KEY: validEnv.SUPABASE_SECRET_KEY,
      }),
    (err) => err.code === 'SERVER_SECRET_EXPOSED_IN_CLIENT_ENV'
  );
});

test('getRuntimeEnvSummary never exposes server secret values', () => {
  const summary = getRuntimeEnvSummary({
    DEPLOYMENT_ENV: 'development',
    CANONICAL_ORIGIN: 'http://localhost:5173',
    APPROVED_SUPABASE_PROJECT_REF: 'devref',
    SUPABASE_URL: 'https://devref.supabase.co',
    SUPABASE_SECRET_KEY: 'do-not-leak-me',
  });
  assert.equal(summary.deploymentEnv, 'development');
  assert.equal(summary.supabaseProjectRef, 'devref');
  assert.equal(summary.hasServerSecret, true);
  assert.equal(JSON.stringify(summary).includes('do-not-leak-me'), false);

  const emptySummary = getRuntimeEnvSummary({ SUPABASE_URL: 'not-valid' });
  assert.equal(emptySummary.deploymentEnv, 'unknown');
  assert.equal(emptySummary.supabaseProjectRef, null);
  assert.equal(emptySummary.hasServerSecret, false);
});
