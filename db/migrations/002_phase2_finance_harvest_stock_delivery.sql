-- Phase 2 Migration 2 (Neon PostgreSQL 17): Finance, Harvest Traceability, Stock Ledger & Delivery
-- All public tables enable Row Level Security (policies applied in Migration 003).

-- ============================================================================
-- 4. FINANCE DOMAIN
-- ============================================================================

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  provider text NOT NULL CHECK (provider IN ('paystack', 'eft', 'manual_verified')),
  provider_reference text NOT NULL UNIQUE CHECK (char_length(btrim(provider_reference)) > 0),
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  captured_cents integer NOT NULL DEFAULT 0 CHECK (captured_cents >= 0 AND captured_cents <= amount_cents),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'authorized', 'captured', 'failed', 'cancelled', 'partially_refunded', 'refunded')
  ),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_payments_order_id ON public.payments(order_id);
CREATE INDEX idx_payments_status ON public.payments(status);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (char_length(btrim(provider)) > 0),
  event_id text NOT NULL CHECK (char_length(btrim(event_id)) > 0),
  event_type text NOT NULL CHECK (char_length(btrim(event_type)) > 0),
  signature_verified boolean NOT NULL DEFAULT false,
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  payload_sanitized jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_at timestamptz,
  processing_error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

CREATE INDEX idx_provider_events_unprocessed ON public.provider_events(received_at) WHERE processed_at IS NULL;

ALTER TABLE public.provider_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'processed', 'failed', 'rejected')),
  provider_refund_reference text UNIQUE,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_refunds_payment_id ON public.refunds(payment_id);
CREATE INDEX idx_refunds_order_id ON public.refunds(order_id);

CREATE TRIGGER trg_refunds_updated_at
  BEFORE UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

CREATE OR REPLACE FUNCTION app_private.enforce_refund_within_captured()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_captured_cents integer;
  v_existing_refunds integer;
BEGIN
  IF NEW.status IN ('rejected', 'failed') THEN
    RETURN NEW;
  END IF;

  SELECT p.captured_cents
    INTO v_captured_cents
    FROM public.payments AS p
   WHERE p.id = NEW.payment_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found for refund', NEW.payment_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  SELECT coalesce(sum(r.amount_cents), 0)
    INTO v_existing_refunds
    FROM public.refunds AS r
   WHERE r.payment_id = NEW.payment_id
     AND r.status IN ('pending', 'approved', 'processed')
     AND r.id <> coalesce(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid);

  IF v_existing_refunds + NEW.amount_cents > v_captured_cents THEN
    RAISE EXCEPTION 'REFUND_EXCEEDS_CAPTURED_AMOUNT: existing %, requested %, captured %',
      v_existing_refunds, NEW.amount_cents, v_captured_cents
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.enforce_refund_within_captured() FROM PUBLIC;

CREATE TRIGGER trg_refunds_within_captured
  BEFORE INSERT OR UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION app_private.enforce_refund_within_captured();

ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  invoice_number text NOT NULL UNIQUE CHECK (char_length(btrim(invoice_number)) > 0),
  storage_bucket text NOT NULL DEFAULT 'private-invoices',
  storage_object_path text NOT NULL UNIQUE CHECK (char_length(btrim(storage_object_path)) > 0),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents integer NOT NULL CHECK (delivery_fee_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + delivery_fee_cents),
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_invoices_order_id ON public.invoices(order_id);

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 5. HARVEST & TRACEABILITY DOMAIN
-- ============================================================================

CREATE TABLE public.apiaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_code text NOT NULL UNIQUE CHECK (char_length(btrim(registration_code)) > 0),
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  town text NOT NULL CHECK (char_length(btrim(town)) > 0),
  province text NOT NULL DEFAULT 'Free State',
  forage_profile text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_apiaries_updated_at
  BEFORE UPDATE ON public.apiaries
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.apiaries ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  apiary_id uuid NOT NULL REFERENCES public.apiaries(id) ON DELETE RESTRICT,
  lot_code text NOT NULL UNIQUE CHECK (char_length(btrim(lot_code)) > 0),
  harvest_date date NOT NULL,
  net_grams integer NOT NULL CHECK (net_grams > 0),
  remaining_grams integer NOT NULL CHECK (remaining_grams >= 0 AND remaining_grams <= net_grams),
  moisture_percent numeric(4, 2) CHECK (moisture_percent IS NULL OR (moisture_percent > 0 AND moisture_percent <= 30)),
  quality_status text NOT NULL DEFAULT 'pending_qc' CHECK (
    quality_status IN ('pending_qc', 'approved', 'quarantined', 'exhausted')
  ),
  quarantine_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_lots_apiary_id ON public.lots(apiary_id);
CREATE INDEX idx_lots_quality_status ON public.lots(quality_status);

CREATE TRIGGER trg_lots_updated_at
  BEFORE UPDATE ON public.lots
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.lots ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.pack_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_code text NOT NULL UNIQUE CHECK (char_length(btrim(run_code)) > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed', 'cancelled')),
  bulk_input_grams integer NOT NULL DEFAULT 0 CHECK (bulk_input_grams >= 0),
  packed_output_grams integer NOT NULL DEFAULT 0 CHECK (packed_output_grams >= 0),
  residual_grams integer NOT NULL DEFAULT 0 CHECK (residual_grams >= 0),
  logged_loss_grams integer NOT NULL DEFAULT 0 CHECK (logged_loss_grams >= 0),
  packed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_pack_run_mass_balance CHECK (
    status <> 'completed'
    OR bulk_input_grams = packed_output_grams + residual_grams + logged_loss_grams
  )
);

CREATE TRIGGER trg_pack_runs_updated_at
  BEFORE UPDATE ON public.pack_runs
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.pack_runs ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.pack_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_run_id uuid NOT NULL REFERENCES public.pack_runs(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.lots(id) ON DELETE RESTRICT,
  grams_used integer NOT NULL CHECK (grams_used > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pack_inputs_pack_run_id ON public.pack_inputs(pack_run_id);
CREATE INDEX idx_pack_inputs_lot_id ON public.pack_inputs(lot_id);

ALTER TABLE public.pack_inputs ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.pack_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_run_id uuid NOT NULL REFERENCES public.pack_runs(id) ON DELETE CASCADE,
  lot_id uuid NOT NULL REFERENCES public.lots(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  batch_code text NOT NULL UNIQUE CHECK (char_length(btrim(batch_code)) > 0),
  units_packed integer NOT NULL CHECK (units_packed > 0),
  unit_weight_grams integer NOT NULL CHECK (unit_weight_grams > 0),
  total_grams integer NOT NULL CHECK (total_grams = units_packed * unit_weight_grams),
  best_before_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pack_outputs_pack_run_id ON public.pack_outputs(pack_run_id);
CREATE INDEX idx_pack_outputs_lot_id ON public.pack_outputs(lot_id);
CREATE INDEX idx_pack_outputs_variant_id ON public.pack_outputs(variant_id);

ALTER TABLE public.pack_outputs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 6. STOCK LEDGER DOMAIN
-- ============================================================================

CREATE TABLE public.stock_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  lot_id uuid REFERENCES public.lots(id) ON DELETE RESTRICT,
  pack_output_id uuid REFERENCES public.pack_outputs(id) ON DELETE RESTRICT,
  batch_code text NOT NULL CHECK (char_length(btrim(batch_code)) > 0),
  on_hand_units integer NOT NULL DEFAULT 0 CHECK (on_hand_units >= 0),
  reserved_units integer NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  allocated_units integer NOT NULL DEFAULT 0 CHECK (allocated_units >= 0),
  quality_status text NOT NULL DEFAULT 'approved' CHECK (quality_status IN ('approved', 'quarantined', 'recalled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_stock_balances_non_negative CHECK (reserved_units + allocated_units <= on_hand_units),
  UNIQUE (variant_id, batch_code)
);

CREATE INDEX idx_stock_items_variant_id ON public.stock_items(variant_id);
CREATE INDEX idx_stock_items_lot_id ON public.stock_items(lot_id);
CREATE INDEX idx_stock_items_status ON public.stock_items(quality_status);

CREATE TRIGGER trg_stock_items_updated_at
  BEFORE UPDATE ON public.stock_items
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.stock_items ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id uuid NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  movement_type text NOT NULL CHECK (
    movement_type IN (
      'pack_in',
      'reserve',
      'release_reservation',
      'allocate',
      'release_allocation',
      'dispatch',
      'quarantine',
      'adjustment'
    )
  ),
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  source_event_key text NOT NULL UNIQUE CHECK (char_length(btrim(source_event_key)) > 0),
  reference_type text,
  reference_id uuid,
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_stock_movements_item_id ON public.stock_movements(stock_item_id, created_at DESC);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id uuid NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  checkout_key text NOT NULL CHECK (char_length(btrim(checkout_key)) >= 12),
  quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'expired', 'released')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stock_item_id, checkout_key)
);

CREATE INDEX idx_stock_reservations_active_expiry ON public.stock_reservations(expires_at) WHERE status = 'active';
CREATE INDEX idx_stock_reservations_order_id ON public.stock_reservations(order_id);

CREATE TRIGGER trg_stock_reservations_updated_at
  BEFORE UPDATE ON public.stock_reservations
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.stock_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id uuid NOT NULL REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_line_id uuid NOT NULL REFERENCES public.order_lines(id) ON DELETE RESTRICT,
  reservation_id uuid REFERENCES public.stock_reservations(id) ON DELETE SET NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'allocated' CHECK (status IN ('allocated', 'dispatched', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_stock_allocations_stock_item_id ON public.stock_allocations(stock_item_id);
CREATE INDEX idx_stock_allocations_order_id ON public.stock_allocations(order_id);
CREATE INDEX idx_stock_allocations_order_line_id ON public.stock_allocations(order_line_id);

CREATE TRIGGER trg_stock_allocations_updated_at
  BEFORE UPDATE ON public.stock_allocations
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.stock_allocations ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 7. DELIVERY DOMAIN
-- ============================================================================

CREATE TABLE public.shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  courier_name text NOT NULL CHECK (char_length(btrim(courier_name)) > 0),
  tracking_number text UNIQUE,
  status text NOT NULL DEFAULT 'preparing' CHECK (
    status IN ('preparing', 'dispatched', 'in_transit', 'delivered', 'exception', 'returned')
  ),
  dispatched_at timestamptz,
  delivered_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_shipments_order_id ON public.shipments(order_id);
CREATE INDEX idx_shipments_status ON public.shipments(status);

CREATE TRIGGER trg_shipments_updated_at
  BEFORE UPDATE ON public.shipments
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.shipment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  order_line_id uuid NOT NULL REFERENCES public.order_lines(id) ON DELETE RESTRICT,
  stock_allocation_id uuid NOT NULL REFERENCES public.stock_allocations(id) ON DELETE RESTRICT,
  batch_code text NOT NULL CHECK (char_length(btrim(batch_code)) > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_shipment_lines_shipment_id ON public.shipment_lines(shipment_id);
CREATE INDEX idx_shipment_lines_order_line_id ON public.shipment_lines(order_line_id);
CREATE INDEX idx_shipment_lines_batch_code ON public.shipment_lines(batch_code);

ALTER TABLE public.shipment_lines ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.delivery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  event_status text NOT NULL CHECK (
    event_status IN ('preparing', 'dispatched', 'in_transit', 'delivered', 'exception', 'returned')
  ),
  location text,
  details text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_delivery_events_shipment_id ON public.delivery_events(shipment_id, occurred_at DESC);

ALTER TABLE public.delivery_events ENABLE ROW LEVEL SECURITY;
