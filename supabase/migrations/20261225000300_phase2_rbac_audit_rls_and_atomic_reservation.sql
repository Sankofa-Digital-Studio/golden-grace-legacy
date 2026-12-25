-- Phase 2 Migration 3: Operations/RBAC/Audit Domain, Triggers, Atomic Reservation & Strict RLS
-- All 37 public tables enforce Row Level Security using TO anon/authenticated + (select auth.uid()).
-- All SECURITY DEFINER helpers live in app_private with SET search_path = '' and REVOKE ALL FROM PUBLIC.

-- ============================================================================
-- 8. OPERATIONS, RBAC, AUDIT & COMMUNICATIONS DOMAIN
-- ============================================================================

CREATE TABLE public.roles (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) > 0),
  description text NOT NULL DEFAULT '',
  is_system boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.permissions (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_.]*$'),
  domain text NOT NULL CHECK (char_length(btrim(domain)) > 0),
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.role_permissions (
  role_code text NOT NULL REFERENCES public.roles(code) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES public.permissions(code) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_code, permission_code)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.staff_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role_code text NOT NULL REFERENCES public.roles(code) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role_code)
);

CREATE INDEX idx_staff_role_assignments_user_active ON public.staff_role_assignments(user_id) WHERE is_active = true AND revoked_at IS NULL;

CREATE TRIGGER trg_staff_role_assignments_updated_at
  BEFORE UPDATE ON public.staff_role_assignments
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.staff_role_assignments ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.staff_permission_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES public.permissions(code) ON DELETE CASCADE,
  effect text NOT NULL CHECK (effect IN ('allow', 'deny')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0),
  expires_at timestamptz,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission_code)
);

CREATE INDEX idx_staff_perm_overrides_user ON public.staff_permission_overrides(user_id);

CREATE TRIGGER trg_staff_permission_overrides_updated_at
  BEFORE UPDATE ON public.staff_permission_overrides
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.staff_permission_overrides ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL CHECK (char_length(btrim(action)) > 0),
  entity_type text NOT NULL CHECK (char_length(btrim(entity_type)) > 0),
  entity_id text,
  request_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_events_created_at ON public.audit_events(created_at DESC);
CREATE INDEX idx_audit_events_entity ON public.audit_events(entity_type, entity_id);

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.enquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  email text,
  phone text,
  subject text NOT NULL DEFAULT 'general',
  message text NOT NULL CHECK (char_length(btrim(message)) > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_enquiries_user_id ON public.enquiries(user_id);
CREATE INDEX idx_enquiries_status ON public.enquiries(status);

CREATE TRIGGER trg_enquiries_updated_at
  BEFORE UPDATE ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.enquiries ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.channel_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp', 'phone')),
  purpose text NOT NULL CHECK (purpose IN ('transactional', 'marketing', 'support')),
  consented boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'storefront',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  UNIQUE (user_id, channel, purpose)
);

CREATE INDEX idx_channel_consents_user_id ON public.channel_consents(user_id);

ALTER TABLE public.channel_consents ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.notification_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(btrim(dedupe_key)) > 0),
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp')),
  template_key text NOT NULL CHECK (char_length(btrim(template_key)) > 0),
  recipient_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_notification_jobs_pending ON public.notification_jobs(scheduled_for) WHERE status = 'queued';

CREATE TRIGGER trg_notification_jobs_updated_at
  BEFORE UPDATE ON public.notification_jobs
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.notification_jobs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- SEED 7 BLUEPRINT ROLES & PERMISSION MATRIX (Page 9 Defaults)
-- ============================================================================

INSERT INTO public.roles (code, display_name, description) VALUES
  ('business_owner', 'Business Owner', 'Full operational oversight; cannot erase audit trail or bypass payment verification.'),
  ('operations_manager', 'Operations Manager', 'Day-to-day orders, stock, harvest, and delivery; no role grants or refund approvals.'),
  ('finance_officer', 'Finance Officer', 'Payment reconciliation, refunds, and invoices; no shipping or role changes.'),
  ('sales_consultant', 'Sales Consultant', 'Orders, quotes, and customer enquiries; cannot mark funds received.'),
  ('dispatch_officer', 'Dispatch Officer', 'Packing, shipments, and tracking; no payment edits or bulk customer exports.'),
  ('content_manager', 'Content Manager', 'Catalogue copy and published content versions; no customer or settlement records.'),
  ('technical_administrator', 'Technical Administrator', 'Platform health, configuration, and audit review; no routine customer access or financial approval.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.permissions (code, domain, description) VALUES
  ('orders.read', 'commerce', 'View customer orders and line items.'),
  ('orders.write', 'commerce', 'Update operational order workflow notes and statuses.'),
  ('payments.read', 'finance', 'View payment and invoice records.'),
  ('payments.reconcile', 'finance', 'Reconcile verified payments and settlement events.'),
  ('refunds.approve', 'finance', 'Approve or initiate refunds within captured payment amount.'),
  ('stock.read', 'stock', 'Inspect batch balances, reservations, and stock movements.'),
  ('stock.manage', 'stock', 'Adjust stock, release holds, and quarantine batches.'),
  ('harvest.manage', 'harvest', 'Manage apiaries, lots, pack runs, and mass-balance records.'),
  ('shipments.manage', 'delivery', 'Create and update shipments, batch lines, and tracking events.'),
  ('content.manage', 'catalogue', 'Draft and publish products, variants, and content versions.'),
  ('enquiries.manage', 'operations', 'View and respond to customer enquiries.'),
  ('staff.roles.manage', 'operations', 'Assign or revoke staff roles and permission overrides.'),
  ('audit.read', 'operations', 'Read append-only audit trail events.'),
  ('customers.export', 'identity', 'Perform authorized customer record exports.'),
  ('system.ops', 'operations', 'Monitor provider webhooks, queues, and system health.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_code, permission_code) VALUES
  -- business_owner (no audit.delete, no payments.bypass_verification exist)
  ('business_owner', 'orders.read'),
  ('business_owner', 'orders.write'),
  ('business_owner', 'payments.read'),
  ('business_owner', 'payments.reconcile'),
  ('business_owner', 'refunds.approve'),
  ('business_owner', 'stock.read'),
  ('business_owner', 'stock.manage'),
  ('business_owner', 'harvest.manage'),
  ('business_owner', 'shipments.manage'),
  ('business_owner', 'content.manage'),
  ('business_owner', 'enquiries.manage'),
  ('business_owner', 'staff.roles.manage'),
  ('business_owner', 'audit.read'),
  ('business_owner', 'customers.export'),
  ('business_owner', 'system.ops'),
  -- operations_manager (no staff.roles.manage, no refunds.approve)
  ('operations_manager', 'orders.read'),
  ('operations_manager', 'orders.write'),
  ('operations_manager', 'payments.read'),
  ('operations_manager', 'stock.read'),
  ('operations_manager', 'stock.manage'),
  ('operations_manager', 'harvest.manage'),
  ('operations_manager', 'shipments.manage'),
  ('operations_manager', 'enquiries.manage'),
  ('operations_manager', 'audit.read'),
  -- finance_officer (no shipments.manage, no staff.roles.manage)
  ('finance_officer', 'orders.read'),
  ('finance_officer', 'payments.read'),
  ('finance_officer', 'payments.reconcile'),
  ('finance_officer', 'refunds.approve'),
  ('finance_officer', 'stock.read'),
  ('finance_officer', 'audit.read'),
  ('finance_officer', 'customers.export'),
  -- sales_consultant (cannot mark funds received)
  ('sales_consultant', 'orders.read'),
  ('sales_consultant', 'orders.write'),
  ('sales_consultant', 'stock.read'),
  ('sales_consultant', 'enquiries.manage'),
  -- dispatch_officer (no payment edits, no bulk customer exports)
  ('dispatch_officer', 'orders.read'),
  ('dispatch_officer', 'stock.read'),
  ('dispatch_officer', 'shipments.manage'),
  -- content_manager (no customer or settlement records)
  ('content_manager', 'content.manage'),
  -- technical_administrator (no routine customer access or financial approval)
  ('technical_administrator', 'audit.read'),
  ('technical_administrator', 'system.ops')
ON CONFLICT (role_code, permission_code) DO NOTHING;

-- ============================================================================
-- INTEGRITY TRIGGERS: APPEND-ONLY AUDIT & LAST BUSINESS OWNER GUARD
-- ============================================================================

CREATE OR REPLACE FUNCTION app_private.prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only and cannot be modified or deleted'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

REVOKE ALL ON FUNCTION app_private.prevent_audit_mutation() FROM PUBLIC;

CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW EXECUTE FUNCTION app_private.prevent_audit_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_events FROM anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.prevent_last_business_owner_removal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remaining_owners integer;
BEGIN
  IF OLD.role_code = 'business_owner'
     AND OLD.is_active = true
     AND OLD.revoked_at IS NULL
     AND (TG_OP = 'DELETE' OR NEW.is_active = false OR NEW.revoked_at IS NOT NULL OR NEW.role_code <> 'business_owner') THEN
    PERFORM 1
      FROM public.staff_role_assignments AS sra
     WHERE sra.role_code = 'business_owner'
       AND sra.is_active = true
       AND sra.revoked_at IS NULL
       FOR UPDATE;

    SELECT count(*)
      INTO v_remaining_owners
      FROM public.staff_role_assignments AS sra
     WHERE sra.role_code = 'business_owner'
       AND sra.is_active = true
       AND sra.revoked_at IS NULL
       AND sra.id <> OLD.id;

    IF v_remaining_owners < 1 THEN
      RAISE EXCEPTION 'LAST_BUSINESS_OWNER_PROTECTED: cannot remove or deactivate the last active business_owner'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.prevent_last_business_owner_removal() FROM PUBLIC;

CREATE TRIGGER trg_staff_role_last_owner_guard
  BEFORE UPDATE OR DELETE ON public.staff_role_assignments
  FOR EACH ROW EXECUTE FUNCTION app_private.prevent_last_business_owner_removal();

-- ============================================================================
-- PRIVATE RBAC HELPERS (MFA aal2 + deny-takes-precedence override resolution)
-- ============================================================================

CREATE OR REPLACE FUNCTION app_private.has_staff_mfa()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

REVOKE ALL ON FUNCTION app_private.has_staff_mfa() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.has_staff_mfa() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.has_staff_permission(p_user_id uuid, p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_active_staff boolean;
  v_override_effect text;
  v_has_role_perm boolean;
BEGIN
  IF p_user_id IS NULL OR p_permission IS NULL THEN
    RETURN false;
  END IF;

  SELECT (p.is_staff AND p.is_active)
    INTO v_is_active_staff
    FROM public.profiles AS p
   WHERE p.id = p_user_id;

  IF NOT coalesce(v_is_active_staff, false) THEN
    RETURN false;
  END IF;

  -- Explicit deny ALWAYS takes precedence over allow overrides and role grants.
  SELECT spo.effect
    INTO v_override_effect
    FROM public.staff_permission_overrides AS spo
   WHERE spo.user_id = p_user_id
     AND spo.permission_code = p_permission
     AND (spo.expires_at IS NULL OR spo.expires_at > now())
   ORDER BY CASE WHEN spo.effect = 'deny' THEN 0 ELSE 1 END
   LIMIT 1;

  IF v_override_effect = 'deny' THEN
    RETURN false;
  END IF;

  IF v_override_effect = 'allow' THEN
    RETURN true;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.staff_role_assignments AS sra
      JOIN public.role_permissions AS rp
        ON rp.role_code = sra.role_code
     WHERE sra.user_id = p_user_id
       AND sra.is_active = true
       AND sra.revoked_at IS NULL
       AND rp.permission_code = p_permission
  ) INTO v_has_role_perm;

  RETURN coalesce(v_has_role_perm, false);
END;
$$;

REVOKE ALL ON FUNCTION app_private.has_staff_permission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.has_staff_permission(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.profile_is_staff(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((SELECT p.is_staff FROM public.profiles AS p WHERE p.id = p_user_id), false);
$$;

REVOKE ALL ON FUNCTION app_private.profile_is_staff(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.profile_is_staff(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.current_staff_can(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app_private.has_staff_mfa()
     AND app_private.has_staff_permission((select auth.uid()), p_permission);
$$;

REVOKE ALL ON FUNCTION app_private.current_staff_can(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.current_staff_can(text) TO authenticated, service_role;

-- ============================================================================
-- ATOMIC STOCK RESERVATION FUNCTION (SELECT ... FOR UPDATE)
-- ============================================================================

CREATE OR REPLACE FUNCTION app_private.reserve_stock_atomic(
  p_stock_item_id uuid,
  p_checkout_key text,
  p_quantity integer,
  p_expires_at timestamptz,
  p_quote_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item public.stock_items%ROWTYPE;
  v_lot_status text;
  v_existing_id uuid;
  v_reservation_id uuid;
  v_available integer;
BEGIN
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'INVALID_RESERVATION_QUANTITY'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'INVALID_RESERVATION_EXPIRY'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT *
    INTO v_item
    FROM public.stock_items AS si
   WHERE si.id = p_stock_item_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STOCK_ITEM_NOT_FOUND'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_item.quality_status <> 'approved' THEN
    RAISE EXCEPTION 'LOT_OR_STOCK_QUARANTINED'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_item.lot_id IS NOT NULL THEN
    SELECT l.quality_status
      INTO v_lot_status
      FROM public.lots AS l
     WHERE l.id = v_item.lot_id;

    IF v_lot_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'LOT_OR_STOCK_QUARANTINED'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Idempotency: return existing active reservation for the same checkout key.
  SELECT sr.id
    INTO v_existing_id
    FROM public.stock_reservations AS sr
   WHERE sr.stock_item_id = p_stock_item_id
     AND sr.checkout_key = p_checkout_key
     AND sr.status = 'active';

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  v_available := v_item.on_hand_units - v_item.reserved_units - v_item.allocated_units;
  IF v_available < p_quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_AVAILABLE_STOCK: available %, requested %', v_available, p_quantity
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.stock_items
     SET reserved_units = reserved_units + p_quantity
   WHERE id = p_stock_item_id;

  INSERT INTO public.stock_reservations (
    stock_item_id,
    checkout_key,
    quote_id,
    order_id,
    quantity,
    status,
    expires_at
  )
  VALUES (
    p_stock_item_id,
    p_checkout_key,
    p_quote_id,
    p_order_id,
    p_quantity,
    'active',
    p_expires_at
  )
  RETURNING id INTO v_reservation_id;

  INSERT INTO public.stock_movements (
    stock_item_id,
    movement_type,
    quantity_delta,
    source_event_key,
    reference_type,
    reference_id,
    actor_user_id,
    notes
  )
  VALUES (
    p_stock_item_id,
    'reserve',
    -p_quantity,
    'reserve:' || p_stock_item_id::text || ':' || p_checkout_key,
    'stock_reservation',
    v_reservation_id,
    p_actor_user_id,
    'Atomic checkout hold'
  );

  RETURN v_reservation_id;
END;
$$;

REVOKE ALL ON FUNCTION app_private.reserve_stock_atomic(uuid, text, integer, timestamptz, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.reserve_stock_atomic(uuid, text, integer, timestamptz, uuid, uuid, uuid) TO service_role;

-- ============================================================================
-- STRICT ROW LEVEL SECURITY POLICIES (ALL 37 PUBLIC TABLES)
-- ============================================================================

-- Catalogue: public read for active/published items only; content_manager write
CREATE POLICY products_public_read ON public.products
  FOR SELECT TO anon, authenticated
  USING (is_active = true);

CREATE POLICY products_staff_manage ON public.products
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('content.manage'))
  WITH CHECK (app_private.current_staff_can('content.manage'));

CREATE POLICY product_variants_public_read ON public.product_variants
  FOR SELECT TO anon, authenticated
  USING (is_active = true AND retired_at IS NULL);

CREATE POLICY product_variants_staff_manage ON public.product_variants
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('content.manage'))
  WITH CHECK (app_private.current_staff_can('content.manage'));

CREATE POLICY content_versions_public_read ON public.content_versions
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

CREATE POLICY content_versions_staff_manage ON public.content_versions
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('content.manage'))
  WITH CHECK (app_private.current_staff_can('content.manage'));

-- Identity: self-ownership only (with staff export/role exceptions)
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = id);

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = id)
  WITH CHECK ((select auth.uid()) = id AND is_staff = app_private.profile_is_staff((select auth.uid())));

CREATE POLICY profiles_staff_read ON public.profiles
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage') OR app_private.current_staff_can('customers.export'));

CREATE POLICY addresses_select_own ON public.addresses
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY addresses_insert_own ON public.addresses
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY addresses_update_own ON public.addresses
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY addresses_delete_own ON public.addresses
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY favourites_select_own ON public.favourites
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY favourites_insert_own ON public.favourites
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY favourites_delete_own ON public.favourites
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

-- Commerce
CREATE POLICY quotes_select_own ON public.quotes
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id OR app_private.current_staff_can('orders.read'));

CREATE POLICY quotes_insert_own ON public.quotes
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY orders_select_own_or_staff ON public.orders
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id OR app_private.current_staff_can('orders.read'));

CREATE POLICY orders_staff_update ON public.orders
  FOR UPDATE TO authenticated
  USING (app_private.current_staff_can('orders.write'))
  WITH CHECK (app_private.current_staff_can('orders.write'));

CREATE POLICY order_lines_select_own_or_staff ON public.order_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('orders.read')
  );

CREATE POLICY address_snapshots_select_own_or_staff ON public.address_snapshots
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('orders.read')
  );

CREATE POLICY order_status_events_select_own_or_staff ON public.order_status_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('orders.read')
  );

-- guest_access: no direct client SELECT; restricted strictly to staff/service
CREATE POLICY guest_access_staff_manage ON public.guest_access
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('system.ops'));

-- Finance
CREATE POLICY payments_select_own_or_staff ON public.payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('payments.read')
  );

CREATE POLICY payments_staff_reconcile ON public.payments
  FOR UPDATE TO authenticated
  USING (app_private.current_staff_can('payments.reconcile'))
  WITH CHECK (app_private.current_staff_can('payments.reconcile'));

CREATE POLICY provider_events_ops_read ON public.provider_events
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('system.ops') OR app_private.current_staff_can('payments.reconcile'));

CREATE POLICY refunds_staff_read ON public.refunds
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('payments.read'));

CREATE POLICY refunds_staff_manage ON public.refunds
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('refunds.approve'))
  WITH CHECK (app_private.current_staff_can('refunds.approve'));

CREATE POLICY invoices_select_own_or_staff ON public.invoices
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('payments.read')
  );

-- Harvest
CREATE POLICY apiaries_staff_read ON public.apiaries
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read') OR app_private.current_staff_can('harvest.manage'));

CREATE POLICY apiaries_staff_manage ON public.apiaries
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('harvest.manage'))
  WITH CHECK (app_private.current_staff_can('harvest.manage'));

CREATE POLICY lots_staff_read ON public.lots
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read') OR app_private.current_staff_can('harvest.manage'));

CREATE POLICY lots_staff_manage ON public.lots
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('harvest.manage'))
  WITH CHECK (app_private.current_staff_can('harvest.manage'));

CREATE POLICY pack_runs_staff_read ON public.pack_runs
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read') OR app_private.current_staff_can('harvest.manage'));

CREATE POLICY pack_runs_staff_manage ON public.pack_runs
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('harvest.manage'))
  WITH CHECK (app_private.current_staff_can('harvest.manage'));

CREATE POLICY pack_inputs_staff_manage ON public.pack_inputs
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('harvest.manage'))
  WITH CHECK (app_private.current_staff_can('harvest.manage'));

CREATE POLICY pack_outputs_staff_manage ON public.pack_outputs
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('harvest.manage'))
  WITH CHECK (app_private.current_staff_can('harvest.manage'));

-- Stock
CREATE POLICY stock_items_staff_read ON public.stock_items
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read'));

CREATE POLICY stock_items_staff_manage ON public.stock_items
  FOR UPDATE TO authenticated
  USING (app_private.current_staff_can('stock.manage'))
  WITH CHECK (app_private.current_staff_can('stock.manage'));

CREATE POLICY stock_movements_staff_read ON public.stock_movements
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read'));

CREATE POLICY stock_reservations_staff_read ON public.stock_reservations
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read'));

CREATE POLICY stock_allocations_staff_read ON public.stock_allocations
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('stock.read') OR app_private.current_staff_can('shipments.manage'));

-- Delivery
CREATE POLICY shipments_select_own_or_staff ON public.shipments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders AS o
       WHERE o.id = order_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('orders.read')
    OR app_private.current_staff_can('shipments.manage')
  );

CREATE POLICY shipments_staff_manage ON public.shipments
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('shipments.manage'))
  WITH CHECK (app_private.current_staff_can('shipments.manage'));

CREATE POLICY shipment_lines_select_own_or_staff ON public.shipment_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.shipments AS s
        JOIN public.orders AS o ON o.id = s.order_id
       WHERE s.id = shipment_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('shipments.manage')
  );

CREATE POLICY shipment_lines_staff_manage ON public.shipment_lines
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('shipments.manage'))
  WITH CHECK (app_private.current_staff_can('shipments.manage'));

CREATE POLICY delivery_events_select_own_or_staff ON public.delivery_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.shipments AS s
        JOIN public.orders AS o ON o.id = s.order_id
       WHERE s.id = shipment_id AND o.user_id = (select auth.uid())
    )
    OR app_private.current_staff_can('shipments.manage')
  );

CREATE POLICY delivery_events_staff_manage ON public.delivery_events
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('shipments.manage'))
  WITH CHECK (app_private.current_staff_can('shipments.manage'));

-- Operations / RBAC / Audit
CREATE POLICY roles_staff_read ON public.roles
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage') OR app_private.current_staff_can('audit.read'));

CREATE POLICY permissions_staff_read ON public.permissions
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage') OR app_private.current_staff_can('audit.read'));

CREATE POLICY role_permissions_staff_read ON public.role_permissions
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage') OR app_private.current_staff_can('audit.read'));

CREATE POLICY staff_role_assignments_select_own_or_admin ON public.staff_role_assignments
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id OR app_private.current_staff_can('staff.roles.manage'));

CREATE POLICY staff_role_assignments_admin_manage ON public.staff_role_assignments
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage'))
  WITH CHECK (app_private.current_staff_can('staff.roles.manage'));

CREATE POLICY staff_permission_overrides_select_own_or_admin ON public.staff_permission_overrides
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id OR app_private.current_staff_can('staff.roles.manage'));

CREATE POLICY staff_permission_overrides_admin_manage ON public.staff_permission_overrides
  FOR ALL TO authenticated
  USING (app_private.current_staff_can('staff.roles.manage'))
  WITH CHECK (app_private.current_staff_can('staff.roles.manage'));

-- Append-only audit_events: NO UPDATE or DELETE policies permitted
CREATE POLICY audit_events_staff_read ON public.audit_events
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('audit.read'));

CREATE POLICY audit_events_staff_insert ON public.audit_events
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = actor_user_id AND app_private.has_staff_mfa());

CREATE POLICY enquiries_select_own_or_staff ON public.enquiries
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id OR app_private.current_staff_can('enquiries.manage'));

CREATE POLICY enquiries_insert_own ON public.enquiries
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY enquiries_staff_update ON public.enquiries
  FOR UPDATE TO authenticated
  USING (app_private.current_staff_can('enquiries.manage'))
  WITH CHECK (app_private.current_staff_can('enquiries.manage'));

CREATE POLICY channel_consents_select_own ON public.channel_consents
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY channel_consents_insert_own ON public.channel_consents
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY channel_consents_update_own ON public.channel_consents
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY notification_jobs_ops_read ON public.notification_jobs
  FOR SELECT TO authenticated
  USING (app_private.current_staff_can('system.ops'));
