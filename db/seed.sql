-- Golden Grace Legacy — Synthetic Development Seed (POPIA-safe, zero real PII)
-- Idempotent seed suitable for local/dev Neon PostgreSQL 17 branches only.

INSERT INTO public.apiaries (id, registration_code, name, town, province, forage_profile, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111101',
  'DFS194-TEST',
  'Virginia DFS194 Synthetic Test Apiary',
  'Virginia',
  'Free State',
  'Wild sunflower and indigenous Free State flora (synthetic fixture)',
  true
)
ON CONFLICT (registration_code) DO NOTHING;

INSERT INTO public.lots (id, apiary_id, lot_code, harvest_date, net_grams, remaining_grams, moisture_percent, quality_status)
VALUES (
  '22222222-2222-4222-8222-222222222201',
  '11111111-1111-4111-8111-111111111101',
  'LOT-2026-TEST-001',
  '2026-04-15',
  50000,
  39500,
  17.20,
  'approved'
)
ON CONFLICT (lot_code) DO NOTHING;

INSERT INTO public.products (id, slug, name, short_description, description, category, origin_region, is_active, sort_order)
VALUES (
  '33333333-3333-4333-8333-333333333301',
  'raw-free-state-honey',
  'Raw Free State Honey',
  'Cold-extracted synthetic test product from Virginia DFS194.',
  'Pure raw artisanal honey fixture used for local development and schema verification.',
  'raw_honey',
  'Virginia, Free State',
  true,
  1
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.product_variants (id, product_id, sku, label, weight_grams, price_cents, currency, is_active)
VALUES (
  '44444444-4444-4444-8444-444444444401',
  '33333333-3333-4333-8333-333333333301',
  'GG-HONEY-500G',
  '500g Glass Jar',
  500,
  13000,
  'ZAR',
  true
)
ON CONFLICT (sku) DO NOTHING;

INSERT INTO public.pack_runs (id, run_code, status, bulk_input_grams, packed_output_grams, residual_grams, logged_loss_grams, completed_at)
VALUES (
  '55555555-5555-4555-8555-555555555501',
  'PACK-2026-TEST-001',
  'completed',
  50000,
  10000,
  39500,
  500,
  '2026-04-20T08:00:00Z'
)
ON CONFLICT (run_code) DO NOTHING;

INSERT INTO public.pack_inputs (id, pack_run_id, lot_id, grams_used)
VALUES (
  '66666666-6666-4666-8666-666666666601',
  '55555555-5555-4555-8555-555555555501',
  '22222222-2222-4222-8222-222222222201',
  10500
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.pack_outputs (id, pack_run_id, lot_id, variant_id, batch_code, units_packed, unit_weight_grams, total_grams, best_before_date)
VALUES (
  '77777777-7777-4777-8777-777777777701',
  '55555555-5555-4555-8555-555555555501',
  '22222222-2222-4222-8222-222222222201',
  '44444444-4444-4444-8444-444444444401',
  'BATCH-2026-TEST-500G-01',
  20,
  500,
  10000,
  '2028-04-20'
)
ON CONFLICT (batch_code) DO NOTHING;

INSERT INTO public.stock_items (id, variant_id, lot_id, pack_output_id, batch_code, on_hand_units, reserved_units, allocated_units, quality_status)
VALUES (
  '88888888-8888-4888-8888-888888888801',
  '44444444-4444-4444-8444-444444444401',
  '22222222-2222-4222-8222-222222222201',
  '77777777-7777-4777-8777-777777777701',
  'BATCH-2026-TEST-500G-01',
  20,
  0,
  0,
  'approved'
)
ON CONFLICT (variant_id, batch_code) DO NOTHING;

INSERT INTO public.stock_movements (id, stock_item_id, movement_type, quantity_delta, source_event_key, reference_type, reference_id, notes)
VALUES (
  '99999999-9999-4999-8999-999999999901',
  '88888888-8888-4888-8888-888888888801',
  'pack_in',
  20,
  'seed:pack_in:BATCH-2026-TEST-500G-01',
  'pack_output',
  '77777777-7777-4777-8777-777777777701',
  'Synthetic initial pack run balance (20 x 500g jars)'
)
ON CONFLICT (source_event_key) DO NOTHING;
