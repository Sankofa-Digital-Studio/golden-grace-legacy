import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCHEMA_DOMAINS, STAFF_ROLE_CODES } from '../src/types/database.js';

const root = fileURLToPath(new URL('..', import.meta.url));

function stripSqlComments(sql) {
  return sql.replace(/--[^\r\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

async function loadAllMigrations() {
  const migrationsDir = join(root, 'db', 'migrations');
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const contents = await Promise.all(
    files.map((file) => readFile(join(migrationsDir, file), 'utf8'))
  );
  return { files, cleanSql: stripSqlComments(contents.join('\n\n')) };
}

test('all 37 Blueprint tables exist across 8 domains in Neon Postgres migrations and enable RLS', async () => {
  const { files, cleanSql } = await loadAllMigrations();
  assert.equal(files.length, 3);

  const expectedTables = Object.values(SCHEMA_DOMAINS).flat();
  assert.equal(expectedTables.length, 37);

  const createdTables = new Set();
  for (const match of cleanSql.matchAll(/\bCREATE\s+TABLE\s+public\.([a-z0-9_]+)\s*\(/gi)) {
    createdTables.add(match[1].toLowerCase());
  }

  const rlsTables = new Set();
  for (const match of cleanSql.matchAll(
    /\bALTER\s+TABLE\s+public\.([a-z0-9_]+)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\b/gi
  )) {
    rlsTables.add(match[1].toLowerCase());
  }

  for (const table of expectedTables) {
    assert.equal(createdTables.has(table), true, `Missing table public.${table}`);
    assert.equal(rlsTables.has(table), true, `Missing ENABLE ROW LEVEL SECURITY on public.${table}`);
  }
  assert.equal(createdTables.size, 37);
  assert.equal(rlsTables.size, 37);
});

test('SQL migrations are pure portable Postgres (zero Supabase auth.* or user_metadata)', async () => {
  const { cleanSql } = await loadAllMigrations();

  assert.equal(cleanSql.includes("current_setting('app.current_user_id', true)"), true);
  assert.equal(/\bauth\.(?:uid|jwt|users|role)\b/i.test(cleanSql), false);
  assert.equal(/\buser_metadata\b|\braw_user_meta_data\b/i.test(cleanSql), false);

  const policies = cleanSql.match(/\bCREATE\s+POLICY\b[\s\S]*?;/gi) || [];
  assert.ok(policies.length >= 37, 'Expected comprehensive RLS policies across all tables');

  for (const stmt of policies) {
    assert.equal(/\bTO\s+(?:anon|authenticated)\b/i.test(stmt), false, `Supabase role in policy: ${stmt}`);
    if (/\bFOR\s+UPDATE\b/i.test(stmt)) {
      assert.equal(/\bUSING\s*\(/i.test(stmt), true, `UPDATE policy missing USING: ${stmt}`);
      assert.equal(/\bWITH\s+CHECK\s*\(/i.test(stmt), true, `UPDATE policy missing WITH CHECK: ${stmt}`);
    }
  }
});

test('all 7 roles, integrity triggers, and atomic FOR UPDATE reservation exist in migrations', async () => {
  const { cleanSql } = await loadAllMigrations();

  assert.equal(STAFF_ROLE_CODES.length, 7);
  for (const role of STAFF_ROLE_CODES) {
    assert.equal(cleanSql.includes(`'${role}'`), true, `Role ${role} not seeded in migrations`);
  }

  assert.equal(cleanSql.includes('app_private.prevent_audit_mutation()'), true);
  assert.equal(cleanSql.includes('app_private.prevent_last_business_owner_removal()'), true);
  assert.equal(cleanSql.includes('app_private.enforce_refund_within_captured()'), true);
  assert.equal(cleanSql.includes('app_private.reserve_stock_atomic('), true);
  assert.equal(/\bFOR\s+UPDATE\b/i.test(cleanSql), true);
  assert.equal(cleanSql.includes('chk_pack_run_mass_balance'), true);
  assert.equal(cleanSql.includes('token_digest text NOT NULL UNIQUE'), true);
});

test('vercel.json, .env.example, and db/seed.sql are configured for Neon Postgres', async () => {
  const vercelCfg = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
  assert.deepEqual(vercelCfg.regions, ['cpt1']);
  const apiNotFoundIdx = vercelCfg.rewrites.findIndex(
    (r) => r.source === '/api/(.*)' && r.destination === '/api/not-found'
  );
  const spaFallbackIdx = vercelCfg.rewrites.findIndex((r) => r.destination === '/index.html');
  assert.equal(vercelCfg.rewrites[0].source, '/api/v1/health');
  assert.ok(apiNotFoundIdx > 0, 'Expected /api/(.*) -> /api/not-found rewrite');
  assert.ok(spaFallbackIdx > apiNotFoundIdx, 'SPA fallback must come after /api/(.*)');
  for (const required of [
    '/api/v1/quotes',
    '/api/v1/orders',
    '/api/v1/orders/:id/payment',
    '/api/v1/webhooks/payments',
    '/api/v1/staff/orders/:id/events',
    '/api/v1/tracking/recover',
    '/api/v1/me/orders',
    '/api/v1/staff/dashboard',
    '/api/v1/staff/packing-runs',
  ]) {
    const idx = vercelCfg.rewrites.findIndex((r) => r.source === required);
    assert.ok(idx >= 0 && idx < apiNotFoundIdx, `${required} must be routed before /api/(.*)`);
  }

  const globalHeaders = vercelCfg.headers.find((rule) => rule.source === '/(.*)').headers;
  assert.equal(
    globalHeaders.some(
      (h) =>
        h.key.toLowerCase() === 'cross-origin-opener-policy' &&
        h.value === 'same-origin-allow-popups'
    ),
    true
  );
  const cspHeader = globalHeaders.find((h) => h.key.toLowerCase() === 'content-security-policy');
  assert.equal(cspHeader.value.includes('supabase.co'), false);

  const envExample = await readFile(join(root, '.env.example'), 'utf8');
  for (const key of [
    'DEPLOYMENT_ENV',
    'CANONICAL_ORIGIN',
    'APPROVED_DB_HOST',
    'DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'PAYSTACK_SECRET_KEY',
    'VITE_PAYSTACK_PUBLIC_KEY',
  ]) {
    assert.equal(envExample.includes(`${key}=`), true, `Missing ${key} in .env.example`);
  }

  const seedSql = await readFile(join(root, 'db', 'seed.sql'), 'utf8');
  assert.equal(seedSql.includes('DFS194-TEST'), true);
  assert.equal(seedSql.includes('50000'), true);
  assert.equal(seedSql.includes('13000'), true);
});
