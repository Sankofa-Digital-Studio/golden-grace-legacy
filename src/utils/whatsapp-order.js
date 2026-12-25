import { formatZar, toCents } from './retail-checkout.js';

export const createWhatsAppDraftRef = () =>
  `GG-WA-${Date.now().toString().slice(-6)}`;

export const buildWhatsAppOrderMessage = ({
  cartItems,
  shipping,
  total,
  orderRef,
  deliveryArea,
}) => {
  const lines = cartItems.map((item, index) => {
    const lineAmount = (toCents(item.price) * Math.max(0, Math.trunc(Number(item.quantity) || 0))) / 100;
    return `${index + 1}. ${item.title} — ${item.selectedSize} × ${item.quantity} (${formatZar(lineAmount)})`;
  });

  const headerLines = [
    'Hi Golden Grace Honey 👋',
    '',
    ...(orderRef ? [`Reference: ${orderRef}`] : []),
    ...(deliveryArea ? [`Delivery area: ${deliveryArea}`] : []),
    'I would like to place this order:',
    ...lines,
    '',
    `Shipping: ${shipping === 0 ? 'Complimentary' : formatZar(shipping)}`,
    `Estimated total: ${formatZar(total)}`,
    '',
    'Please confirm availability, delivery/collection details and payment instructions.',
  ];

  return headerLines.join('\n');
};

export const buildWhatsAppOrderUrl = ({
  number,
  cartItems,
  shipping,
  total,
  orderRef,
  deliveryArea,
}) => {
  const message = buildWhatsAppOrderMessage({
    cartItems,
    shipping,
    total,
    orderRef,
    deliveryArea,
  });
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
};
