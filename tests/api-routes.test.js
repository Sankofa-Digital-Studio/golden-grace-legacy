import test from 'node:test';
import assert from 'node:assert/strict';

import healthHandler from '../api/v1/health.js';
import notFoundHandler from '../api/[...path].js';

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
