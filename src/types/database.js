/**
 * Golden Grace Legacy — Phase 2 Database Schema Domain & Role Contracts
 * Generated TypeScript definitions will replace/extend these once Phase 2B
 * connects a live Supabase project via `supabase gen types`.
 */

export const SCHEMA_DOMAINS = Object.freeze({
  identity: Object.freeze(['profiles', 'addresses', 'favourites', 'guest_access']),
  catalogue: Object.freeze(['products', 'product_variants', 'content_versions']),
  commerce: Object.freeze([
    'quotes',
    'orders',
    'order_lines',
    'address_snapshots',
    'order_status_events',
  ]),
  finance: Object.freeze(['payments', 'provider_events', 'refunds', 'invoices']),
  harvest: Object.freeze(['apiaries', 'lots', 'pack_runs', 'pack_inputs', 'pack_outputs']),
  stock: Object.freeze([
    'stock_items',
    'stock_movements',
    'stock_reservations',
    'stock_allocations',
  ]),
  delivery: Object.freeze(['shipments', 'shipment_lines', 'delivery_events']),
  operations: Object.freeze([
    'roles',
    'permissions',
    'role_permissions',
    'staff_role_assignments',
    'staff_permission_overrides',
    'audit_events',
    'enquiries',
    'channel_consents',
    'notification_jobs',
  ]),
});

export const STAFF_ROLE_CODES = Object.freeze([
  'business_owner',
  'operations_manager',
  'finance_officer',
  'sales_consultant',
  'dispatch_officer',
  'content_manager',
  'technical_administrator',
]);

/**
 * @typedef {Object} OrderRecord
 * @property {string} id
 * @property {string} order_reference
 * @property {string} checkout_key
 * @property {string|null} user_id
 * @property {'ZAR'} currency
 * @property {number} subtotal_cents
 * @property {number} delivery_fee_cents
 * @property {number} total_cents
 * @property {'pending_payment'|'paid'|'packed'|'dispatched'|'delivered'|'cancelled'|'refunded'} status
 * @property {string} placed_at
 */

/**
 * @typedef {Object} StockItemRecord
 * @property {string} id
 * @property {string} variant_id
 * @property {string|null} lot_id
 * @property {string} batch_code
 * @property {number} on_hand_units
 * @property {number} reserved_units
 * @property {number} allocated_units
 * @property {'approved'|'quarantined'|'recalled'} quality_status
 */

/**
 * @typedef {Object} PackRunMassBalance
 * @property {number} bulk_input_grams
 * @property {number} packed_output_grams
 * @property {number} residual_grams
 * @property {number} logged_loss_grams
 */

/**
 * @typedef {Object} AuditEventRecord
 * @property {string} id
 * @property {string|null} actor_user_id
 * @property {string|null} actor_role
 * @property {string} action
 * @property {string} entity_type
 * @property {string|null} entity_id
 * @property {string|null} request_id
 * @property {Record<string, unknown>} metadata
 * @property {string} created_at
 */
