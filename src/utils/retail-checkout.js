export const FREE_SHIPPING_THRESHOLD = 500;
const STANDARD_COURIER_FEE = 75;

// The SKU check also protects older saved bags that lack catalogue metadata.
export function isServiceEnquiry(item) {
  return item?.category === 'Bee Services' || /^bee-service-/.test(item?.id ?? '');
}

export function retailCartItems(items) {
  return items.filter((item) => item && !isServiceEnquiry(item));
}

export function retailCartSummary(items) {
  const cartItems = retailCartItems(items);
  const subtotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const shipping =
    cartItems.length === 0 || subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_COURIER_FEE;

  return {
    cartItems,
    subtotal,
    shipping,
    total: subtotal + shipping,
    amountToFreeShipping: Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal),
    freeShippingPercent: Math.min(100, Math.round((subtotal / FREE_SHIPPING_THRESHOLD) * 100)),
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
