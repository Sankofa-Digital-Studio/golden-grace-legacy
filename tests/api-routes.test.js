import test from 'node:test';
import assert from 'node:assert/strict';

import healthHandler from '../api/v1/health.js';
import notFoundHandler from '../api/not-found.js';
import {
  EnvParityError,
  normalizeNeonHost,
  parseDatabaseHost,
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

test('normalizeNeonHost and parseDatabaseHost handle pooled, unpooled, local and invalid URLs', () => {
  assert.equal(
    normalizeNeonHost('ep-cool-honey-123-pooler.eu-west-2.aws.neon.tech'),
    'ep-cool-honey-123.eu-west-2.aws.neon.tech'
  );
  assert.equal(
    parseDatabaseHost(
      'postgresql://user:pass@ep-cool-honey-123-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require'
    ),
    'ep-cool-honey-123-pooler.eu-west-2.aws.neon.tech'
  );
  assert.equal(
    parseDatabaseHost('postgres://user:pass@localhost:5432/golden_grace', {
      deploymentEnv: 'development',
    }),
    'localhost'
  );

  assert.throws(
    () => parseDatabaseHost(''),
    (err) => err instanceof EnvParityError && err.code === 'MISSING_DATABASE_URL'
  );
  assert.throws(
    () => parseDatabaseHost('not-a-url'),
    (err) => err instanceof EnvParityError && err.code === 'INVALID_DATABASE_URL'
  );
  assert.throws(
    () => parseDatabaseHost('https://ep-cool.neon.tech/neondb?sslmode=require'),
    (err) => err instanceof EnvParityError && err.code === 'INVALID_DATABASE_PROTOCOL'
  );
  assert.throws(
    () => parseDatabaseHost('postgresql://ep-cool.neon.tech/neondb', { deploymentEnv: 'preview' }),
    (err) => err instanceof EnvParityError && err.code === 'INSECURE_DATABASE_SSL'
  );
});

test('validateServerEnv enforces Neon host parity, HTTPS origin, and secret isolation', () => {
  const validEnv = {
    DEPLOYMENT_ENV: 'preview',
    CANONICAL_ORIGIN: 'https://goldengrace-preview.vercel.app',
    APPROVED_DB_HOST: 'ep-preview-123-pooler.eu-west-2.aws.neon.tech',
    DATABASE_URL:
      'postgresql://user:fixture@ep-preview-123-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require',
    DATABASE_URL_UNPOOLED:
      'postgresql://user:fixture@ep-preview-123.eu-west-2.aws.neon.tech/neondb?sslmode=require',
    PAYSTACK_SECRET_KEY: 'sk_test_fixture_server_only_value',
    VITE_PAYSTACK_PUBLIC_KEY: 'pk_test_fixture_public_value',
  };

  const result = validateServerEnv(validEnv);
  assert.equal(result.deploymentEnv, 'preview');
  assert.equal(result.databaseHost, 'ep-preview-123-pooler.eu-west-2.aws.neon.tech');
  assert.equal(result.unpooledHost, 'ep-preview-123.eu-west-2.aws.neon.tech');
  assert.equal(result.hasDatabaseUrl, true);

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
    () => validateServerEnv({ ...validEnv, APPROVED_DB_HOST: '' }),
    (err) => err.code === 'MISSING_APPROVED_DB_HOST'
  );
  assert.throws(
    () =>
      validateServerEnv({
        ...validEnv,
        DATABASE_URL:
          'postgresql://user:fixture@ep-prod-999-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require',
      }),
    (err) => err.code === 'DATABASE_HOST_MISMATCH'
  );
  assert.throws(
    () =>
      validateServerEnv({
        ...validEnv,
        DATABASE_URL_UNPOOLED:
          'postgresql://user:fixture@ep-other-999.eu-west-2.aws.neon.tech/neondb?sslmode=require',
      }),
    (err) => err.code === 'UNPOOLED_DATABASE_HOST_MISMATCH'
  );
  assert.throws(
    () =>
      validateServerEnv({
        ...validEnv,
        VITE_LEAKED_DB: validEnv.DATABASE_URL,
      }),
    (err) => err.code === 'SERVER_SECRET_EXPOSED_IN_CLIENT_ENV'
  );
});

test('getRuntimeEnvSummary never exposes connection string credentials', () => {
  const secretUrl =
    'postgresql://admin:do-not-leak-me@ep-dev-123-pooler.eu-west-2.aws.neon.tech/neondb?sslmode=require';
  const summary = getRuntimeEnvSummary({
    DEPLOYMENT_ENV: 'development',
    CANONICAL_ORIGIN: 'http://localhost:5173',
    APPROVED_DB_HOST: 'ep-dev-123-pooler.eu-west-2.aws.neon.tech',
    DATABASE_URL: secretUrl,
  });
  assert.equal(summary.deploymentEnv, 'development');
  assert.equal(summary.databaseHost, 'ep-dev-123-pooler.eu-west-2.aws.neon.tech');
  assert.equal(summary.hasDatabaseUrl, true);
  assert.equal(JSON.stringify(summary).includes('do-not-leak-me'), false);

  const emptySummary = getRuntimeEnvSummary({ DATABASE_URL: 'not-valid' });
  assert.equal(emptySummary.deploymentEnv, 'unknown');
  assert.equal(emptySummary.databaseHost, null);
  assert.equal(emptySummary.hasDatabaseUrl, true);
});
