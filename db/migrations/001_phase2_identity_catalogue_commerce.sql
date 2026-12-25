-- Phase 2 Migration 1 (Neon PostgreSQL 17): Extensions, Private Schema, Catalogue, Identity & Commerce
-- Portable standard PostgreSQL — zero Supabase auth.* dependencies.
-- Conventions:
--   - UUID primary keys; distinct human-readable order_reference on orders
--   - Integer ZAR cents for all money; integer grams for all weights
--   - UTC timestamptz columns
--   - Session identity passed per transaction via SET LOCAL app.current_user_id / app.current_aal / app.is_service_role
--   - Every public table enables Row Level Security (policies applied in Migration 003)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

REVOKE ALL ON FUNCTION app_private.current_user_id() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.current_aal()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(nullif(current_setting('app.current_aal', true), ''), 'aal1');
$$;

REVOKE ALL ON FUNCTION app_private.current_aal() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.is_service_context()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(nullif(current_setting('app.is_service_role', true), ''), 'false') = 'true';
$$;

REVOKE ALL ON FUNCTION app_private.is_service_context() FROM PUBLIC;

CREATE OR REPLACE FUNCTION app_private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.set_updated_at() FROM PUBLIC;

-- ============================================================================
-- 1. CATALOGUE DOMAIN
-- ============================================================================

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (char_length(btrim(name)) > 0),
  short_description text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'raw_honey',
  origin_region text NOT NULL DEFAULT 'Free State, South Africa',
  image_url text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  sku text NOT NULL UNIQUE CHECK (char_length(btrim(sku)) > 0),
  label text NOT NULL CHECK (char_length(btrim(label)) > 0),
  weight_grams integer NOT NULL CHECK (weight_grams > 0),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  is_active boolean NOT NULL DEFAULT true,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_product_variants_product_id ON public.product_variants(product_id);
CREATE INDEX idx_product_variants_active ON public.product_variants(is_active) WHERE is_active = true;

CREATE TRIGGER trg_product_variants_updated_at
  BEFORE UPDATE ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.content_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_key text NOT NULL CHECK (char_length(btrim(content_key)) > 0),
  version_number integer NOT NULL CHECK (version_number > 0),
  locale text NOT NULL DEFAULT 'en-ZA',
  title text NOT NULL CHECK (char_length(btrim(title)) > 0),
  body_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  author_user_id uuid,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (content_key, locale, version_number)
);

CREATE INDEX idx_content_versions_lookup ON public.content_versions(content_key, locale, status);

CREATE TRIGGER trg_content_versions_updated_at
  BEFORE UPDATE ON public.content_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.content_versions ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 2. IDENTITY DOMAIN
-- ============================================================================

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text UNIQUE,
  email text UNIQUE,
  full_name text NOT NULL DEFAULT '',
  phone text,
  is_staff boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  mfa_enrolled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_profiles_staff_active ON public.profiles(is_staff, is_active) WHERE is_staff = true;

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'Delivery',
  recipient_name text NOT NULL CHECK (char_length(btrim(recipient_name)) > 0),
  phone text NOT NULL CHECK (char_length(btrim(phone)) > 0),
  street_address text NOT NULL CHECK (char_length(btrim(street_address)) > 0),
  suburb text NOT NULL DEFAULT '',
  city text NOT NULL CHECK (char_length(btrim(city)) > 0),
  province text NOT NULL CHECK (
    province IN (
      'Eastern Cape',
      'Free State',
      'Gauteng',
      'KwaZulu-Natal',
      'Limpopo',
      'Mpumalanga',
      'North West',
      'Northern Cape',
      'Western Cape'
    )
  ),
  postal_code text NOT NULL CHECK (postal_code ~ '^[0-9]{4}$'),
  country_code text NOT NULL DEFAULT 'ZA' CHECK (country_code = 'ZA'),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_addresses_user_id ON public.addresses(user_id);

CREATE TRIGGER trg_addresses_updated_at
  BEFORE UPDATE ON public.addresses
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.favourites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);

CREATE INDEX idx_favourites_user_id ON public.favourites(user_id);
CREATE INDEX idx_favourites_product_id ON public.favourites(product_id);

ALTER TABLE public.favourites ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 3. COMMERCE DOMAIN
-- ============================================================================

CREATE TABLE public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_key text NOT NULL UNIQUE CHECK (char_length(btrim(checkout_key)) >= 12),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents integer NOT NULL CHECK (delivery_fee_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + delivery_fee_cents),
  lines_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'expired', 'cancelled')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_quotes_user_id ON public.quotes(user_id);
CREATE INDEX idx_quotes_expires_at ON public.quotes(expires_at) WHERE status = 'active';

CREATE TRIGGER trg_quotes_updated_at
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_reference text NOT NULL UNIQUE CHECK (char_length(btrim(order_reference)) >= 8),
  checkout_key text NOT NULL UNIQUE CHECK (char_length(btrim(checkout_key)) >= 12),
  quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  customer_email text,
  customer_phone text,
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents >= 0),
  delivery_fee_cents integer NOT NULL CHECK (delivery_fee_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + delivery_fee_cents),
  status text NOT NULL DEFAULT 'pending_payment' CHECK (
    status IN (
      'pending_payment',
      'paid',
      'packed',
      'dispatched',
      'delivered',
      'cancelled',
      'refunded'
    )
  ),
  notes text,
  placed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_orders_user_id ON public.orders(user_id);
CREATE INDEX idx_orders_status ON public.orders(status);
CREATE INDEX idx_orders_placed_at ON public.orders(placed_at DESC);

CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  sku_snapshot text NOT NULL CHECK (char_length(btrim(sku_snapshot)) > 0),
  product_name_snapshot text NOT NULL CHECK (char_length(btrim(product_name_snapshot)) > 0),
  variant_label_snapshot text NOT NULL CHECK (char_length(btrim(variant_label_snapshot)) > 0),
  weight_grams_snapshot integer NOT NULL CHECK (weight_grams_snapshot > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents integer NOT NULL CHECK (line_total_cents = unit_price_cents * quantity),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_lines_order_id ON public.order_lines(order_id);
CREATE INDEX idx_order_lines_variant_id ON public.order_lines(variant_id);

ALTER TABLE public.order_lines ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.address_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  recipient_name text NOT NULL CHECK (char_length(btrim(recipient_name)) > 0),
  phone text NOT NULL CHECK (char_length(btrim(phone)) > 0),
  street_address text NOT NULL CHECK (char_length(btrim(street_address)) > 0),
  suburb text NOT NULL DEFAULT '',
  city text NOT NULL CHECK (char_length(btrim(city)) > 0),
  province text NOT NULL CHECK (
    province IN (
      'Eastern Cape',
      'Free State',
      'Gauteng',
      'KwaZulu-Natal',
      'Limpopo',
      'Mpumalanga',
      'North West',
      'Northern Cape',
      'Western Cape'
    )
  ),
  postal_code text NOT NULL CHECK (postal_code ~ '^[0-9]{4}$'),
  country_code text NOT NULL DEFAULT 'ZA' CHECK (country_code = 'ZA'),
  delivery_instructions text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.address_snapshots ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.order_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL CHECK (
    to_status IN (
      'pending_payment',
      'paid',
      'packed',
      'dispatched',
      'delivered',
      'cancelled',
      'refunded'
    )
  ),
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_status_events_order_id ON public.order_status_events(order_id);

ALTER TABLE public.order_status_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.guest_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_accessed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_guest_access_order_id ON public.guest_access(order_id);
CREATE INDEX idx_guest_access_expires_at ON public.guest_access(expires_at) WHERE revoked_at IS NULL;

ALTER TABLE public.guest_access ENABLE ROW LEVEL SECURITY;
