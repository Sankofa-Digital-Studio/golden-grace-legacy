import test from 'node:test';
import assert from 'node:assert/strict';

import { SHOP_PRODUCTS, resolveProductOption } from '../src/data/shop-products.js';
import { buildWhatsAppOrderMessage } from '../src/utils/whatsapp-order.js';
import {
  buildServiceEnquiryUrl,
  formatZar,
  isServiceEnquiry,
  retailCartSummary,
  validateDeliveryDetails,
} from '../src/utils/retail-checkout.js';

test('cart commerce: subtotal, shipping, and free courier goal gradient', () => {
  const calculateCartSummary = (items) => {
    const summary = retailCartSummary(items);
    return {
      ...summary,
      hasFreeCourier: summary.shipping === 0 && summary.cartItems.length > 0,
    };
  };

  // Case 1: Empty cart
  const emptySummary = calculateCartSummary([]);
  assert.equal(emptySummary.subtotal, 0);
  assert.equal(emptySummary.shipping, 0);
  assert.equal(emptySummary.total, 0);
  assert.equal(emptySummary.hasFreeCourier, false);

  // Case 2: Under threshold (e.g. 1 jar R145)
  const underThreshold = calculateCartSummary([
    { id: 'aloe', title: 'Aloe Ferox Reserve', price: 145, quantity: 1, selectedSize: '375g' },
  ]);
  assert.equal(underThreshold.subtotal, 145);
  assert.equal(underThreshold.shipping, 75);
  assert.equal(underThreshold.amountToFreeShipping, 355);
  assert.equal(underThreshold.freeShippingPercent, 29);
  assert.equal(underThreshold.total, 220);
  assert.equal(underThreshold.hasFreeCourier, false);

  // Case 3: Exactly at threshold (R500)
  const atThreshold = calculateCartSummary([
    { id: 'gift-suite', title: 'The Legacy Gift Suite', price: 250, quantity: 2, selectedSize: 'Set' },
  ]);
  assert.equal(atThreshold.subtotal, 500);
  assert.equal(atThreshold.shipping, 0);
  assert.equal(atThreshold.amountToFreeShipping, 0);
  assert.equal(atThreshold.freeShippingPercent, 100);
  assert.equal(atThreshold.total, 500);
  assert.equal(atThreshold.hasFreeCourier, true);

  // Case 4: Over threshold (R635)
  const overThreshold = calculateCartSummary([
    { id: 'aloe', title: 'Aloe Ferox Reserve', price: 145, quantity: 3, selectedSize: '500g' },
    { id: 'cosmos', title: 'Highland Cosmos', price: 200, quantity: 1, selectedSize: '500g' },
  ]);
  assert.equal(overThreshold.subtotal, 635);
  assert.equal(overThreshold.shipping, 0);
  assert.equal(overThreshold.total, 635);
  assert.equal(overThreshold.hasFreeCourier, true);
});

test('cart state: quantity modifications and removal logic', () => {
  const addItem = (cart, newItem) => {
    const existingIndex = cart.findIndex(
      (item) => item.id === newItem.id && item.selectedSize === newItem.selectedSize
    );
    if (existingIndex > -1) {
      return cart.map((item, idx) =>
        idx === existingIndex ? { ...item, quantity: item.quantity + (newItem.quantity || 1) } : item
      );
    }
    return [...cart, { ...newItem, quantity: newItem.quantity || 1 }];
  };

  const updateQuantity = (cart, id, selectedSize, newQty) => {
    if (newQty <= 0) {
      return cart.filter((item) => !(item.id === id && item.selectedSize === selectedSize));
    }
    return cart.map((item) =>
      item.id === id && item.selectedSize === selectedSize ? { ...item, quantity: newQty } : item
    );
  };

  let cart = [];
  cart = addItem(cart, { id: 'aloe', title: 'Aloe', price: 145, selectedSize: '500g' });
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);

  // Add same item again -> increments quantity
  cart = addItem(cart, { id: 'aloe', title: 'Aloe', price: 145, selectedSize: '500g' });
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 2);

  // Add same product in different size -> creates new line item
  cart = addItem(cart, { id: 'aloe', title: 'Aloe', price: 110, selectedSize: '375g' });
  assert.equal(cart.length, 2);

  // Decrement to 1
  cart = updateQuantity(cart, 'aloe', '500g', 1);
  assert.equal(cart.find((i) => i.selectedSize === '500g').quantity, 1);

  // Decrement to 0 -> removes item
  cart = updateQuantity(cart, 'aloe', '500g', 0);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].selectedSize, '375g');
});

test('all bee-service catalogue entries are enquiry-only, including saved rows without category', () => {
  const services = SHOP_PRODUCTS.filter((product) => product.category === 'Bee Services');
  assert.equal(services.length, 5);
  for (const product of services) {
    assert.equal(isServiceEnquiry(product), true);
    assert.equal(isServiceEnquiry({ id: product.id }), true);
  }
  const savedService = { id: 'bee-service-assessment', quantity: 1, price: 600 };
  const summary = retailCartSummary([savedService]);
  assert.deepEqual(summary.cartItems, []);
  assert.equal(summary.total, 0);
});

test('a previously mixed R95 jar and R600 assessment keeps the R75 estimate in cart and WhatsApp', () => {
  const group = SHOP_PRODUCTS.find((product) => product.id === 'pure-honey');
  const jar = { ...resolveProductOption(group, '250g'), quantity: 1 };
  const service = { id: 'bee-service-assessment', title: 'Site Assessment', quantity: 1, price: 600 };
  assert.equal(jar.price, 95);
  const summary = retailCartSummary([null, jar, service]);
  assert.deepEqual(summary.cartItems, [jar]);
  assert.equal(summary.subtotal, 95);
  assert.equal(summary.shipping, 75);
  assert.equal(summary.total, 170);
  const message = buildWhatsAppOrderMessage(summary);
  assert.match(message, /Shipping: R75/);
  assert.match(message, /Estimated total: R170/);
  assert.doesNotMatch(message, /Complimentary|Assessment|R600/);
});

test('courier threshold is unchanged: R499 pays R75; R500 qualifies for free courier', () => {
  const service = { id: 'bee-service-tier-1', price: 3150, quantity: 1 };
  for (const [price, expectedShipping] of [[499, 75], [500, 0]]) {
    const summary = retailCartSummary([{ id: 'gift', price, quantity: 1 }, service]);
    assert.equal(summary.subtotal, price);
    assert.equal(summary.shipping, expectedShipping);
    assert.equal(summary.total, price + expectedShipping);
  }
});

test('the service link opens an enquiry draft, not an order or a payment link', () => {
  const service = SHOP_PRODUCTS.find((product) => product.id === 'bee-service-assessment');
  const link = new URL(buildServiceEnquiryUrl({ number: '27123456789', service }));
  assert.equal(link.hostname, 'wa.me');
  assert.equal(link.pathname, '/27123456789');
  const draft = link.searchParams.get('text');
  assert.match(draft, /Site Assessment/);
  assert.match(draft, /confirm service availability/);
  assert.doesNotMatch(draft, /Shipping|Please confirm payment|would like to place this order/i);
});

test('T01 pricing boundaries: integer-cent precision at R499.99, R500.00, R500.01, and 4->3 jars', () => {
  const empty = retailCartSummary([]);
  assert.equal(empty.canCheckout, false);
  assert.equal(empty.totalCents, 0);

  const justBelow = retailCartSummary([{ id: 'jar', price: 499.99, quantity: 1 }]);
  assert.equal(justBelow.subtotalCents, 49999);
  assert.equal(justBelow.shippingCents, 7500);
  assert.equal(justBelow.totalCents, 57499);
  assert.equal(formatZar(justBelow.total), 'R574.99');

  const atThreshold = retailCartSummary([{ id: 'jar', price: 500, quantity: 1 }]);
  assert.equal(atThreshold.subtotalCents, 50000);
  assert.equal(atThreshold.shippingCents, 0);
  assert.equal(atThreshold.totalCents, 50000);
  assert.equal(formatZar(atThreshold.total), 'R500');

  const above = retailCartSummary([{ id: 'jar', price: 500.01, quantity: 1 }]);
  assert.equal(above.subtotalCents, 50001);
  assert.equal(above.shippingCents, 0);
  assert.equal(above.totalCents, 50001);
  assert.equal(formatZar(above.total), 'R500.01');

  const fourJars = retailCartSummary([{ id: 'jar-500', price: 130, quantity: 4 }]);
  assert.equal(fourJars.subtotalCents, 52000);
  assert.equal(fourJars.shippingCents, 0);
  assert.equal(fourJars.totalCents, 52000);

  const threeJars = retailCartSummary([{ id: 'jar-500', price: 130, quantity: 3 }]);
  assert.equal(threeJars.subtotalCents, 39000);
  assert.equal(threeJars.shippingCents, 7500);
  assert.equal(threeJars.totalCents, 46500);
});

test('delivery validation accepts valid SA addresses and rejects incomplete or unsupported ones', () => {
  const valid = validateDeliveryDetails({
    name: 'Naledi Khumalo',
    email: 'naledi@example.co.za',
    mobile: '079 430 1648',
    street: '14 Jan Cilliers St',
    suburb: 'Virginia Central',
    town: 'Virginia',
    province: 'Free State',
    postalCode: '9430',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized.postalCode, '9430');

  const invalid = validateDeliveryDetails({
    name: 'A',
    email: 'bad-email',
    mobile: '123',
    street: '1',
    suburb: '',
    town: '',
    province: 'Lesotho',
    postalCode: '94',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.email);
  assert.ok(invalid.errors.mobile);
  assert.ok(invalid.errors.street);
  assert.ok(invalid.errors.suburb);
  assert.ok(invalid.errors.town);
  assert.ok(invalid.errors.province);
  assert.ok(invalid.errors.postalCode);
});
