export const FREE_SHIPPING_THRESHOLD = 500;
export const FREE_SHIPPING_THRESHOLD_CENTS = 50000;
export const STANDARD_COURIER_FEE = 75;
export const STANDARD_COURIER_FEE_CENTS = 7500;

export const SA_PROVINCES = [
  'Eastern Cape',
  'Free State',
  'Gauteng',
  'KwaZulu-Natal',
  'Limpopo',
  'Mpumalanga',
  'North West',
  'Northern Cape',
  'Western Cape',
];

export function toCents(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric * 100);
}

export function formatZar(amount) {
  const cents = toCents(amount);
  return cents % 100 === 0 ? `R${cents / 100}` : `R${(cents / 100).toFixed(2)}`;
}

// The SKU check also protects older saved bags that lack catalogue metadata.
export function isServiceEnquiry(item) {
  return item?.category === 'Bee Services' || /^bee-service-/.test(item?.id ?? '');
}

export function retailCartItems(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item) =>
      item &&
      !isServiceEnquiry(item) &&
      Number.isFinite(Number(item.price)) &&
      Math.trunc(Number(item.quantity) || 0) > 0
  );
}

export function retailCartSummary(items) {
  const cartItems = retailCartItems(items);
  const subtotalCents = cartItems.reduce((sum, item) => {
    const qty = Math.max(0, Math.trunc(Number(item.quantity) || 0));
    return sum + toCents(item.price) * qty;
  }, 0);

  const shippingCents =
    cartItems.length === 0 || subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS
      ? 0
      : STANDARD_COURIER_FEE_CENTS;
  const totalCents = subtotalCents + shippingCents;
  const amountToFreeShippingCents = Math.max(0, FREE_SHIPPING_THRESHOLD_CENTS - subtotalCents);

  return {
    cartItems,
    subtotalCents,
    shippingCents,
    totalCents,
    amountToFreeShippingCents,
    subtotal: subtotalCents / 100,
    shipping: shippingCents / 100,
    total: totalCents / 100,
    amountToFreeShipping: amountToFreeShippingCents / 100,
    freeShippingPercent: Math.min(
      100,
      Math.round((subtotalCents / FREE_SHIPPING_THRESHOLD_CENTS) * 100)
    ),
    canCheckout: cartItems.length > 0,
  };
}

export function validateDeliveryDetails(details = {}) {
  const errors = {};
  const normalized = {
    name: String(details.name ?? '').trim(),
    email: String(details.email ?? '').trim(),
    mobile: String(details.mobile ?? '').trim(),
    street: String(details.street ?? '').trim(),
    suburb: String(details.suburb ?? '').trim(),
    town: String(details.town ?? '').trim(),
    province: String(details.province ?? '').trim(),
    postalCode: String(details.postalCode ?? '').trim(),
    unit: String(details.unit ?? '').trim(),
    instructions: String(details.instructions ?? '').trim(),
  };

  if (normalized.name.length < 2) {
    errors.name = 'Enter the recipient name.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.email)) {
    errors.email = 'Enter a valid email address for receipts and tracking.';
  }

  const digits = normalized.mobile.replace(/\D/g, '');
  const validSaMobile =
    (digits.length === 10 && digits.startsWith('0')) ||
    (digits.length === 11 && digits.startsWith('27'));
  if (!validSaMobile) {
    errors.mobile = 'Enter a valid 10-digit South African mobile number (or +27...).';
  }

  if (normalized.street.length < 3) {
    errors.street = 'Enter a street number and street name.';
  }
  if (normalized.suburb.length < 2) {
    errors.suburb = 'Enter a suburb or estate.';
  }
  if (normalized.town.length < 2) {
    errors.town = 'Enter a city or town.';
  }
  if (!SA_PROVINCES.includes(normalized.province)) {
    errors.province = 'Delivery outside the 9 South African provinces requires concierge confirmation.';
  }
  if (!/^\d{4}$/.test(normalized.postalCode)) {
    errors.postalCode = 'Enter a 4-digit South African postal code.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized,
  };
}

export function buildServiceEnquiryUrl({ number, service }) {
  const text = [
    'Hi Golden Grace Legacy,',
    `I’d like to enquire about: ${service.title}.`,
    'Please confirm service availability in my area, what is included, and the applicable fee before booking.',
  ].join('\n');

  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
