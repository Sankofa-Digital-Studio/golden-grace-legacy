import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CART_STORAGE_VERSION,
  rehydrateStoredCart,
  serializeCartForStorage,
} from '../src/utils/cart-storage.js';
import { SHOP_PRODUCTS, resolveProductOption } from '../src/data/shop-products.js';

test('serializeCartForStorage persists only versioned ID, size, and quantity', () => {
  const group = SHOP_PRODUCTS.find((p) => p.id === 'pure-honey');
  const item = { ...resolveProductOption(group, '500g'), quantity: 2 };
  const payload = serializeCartForStorage([
    item,
    { id: 'bee-service-assessment', category: 'Bee Services', quantity: 1 },
    { id: 'bad', quantity: 0 },
  ]);

  assert.equal(payload.version, CART_STORAGE_VERSION);
  assert.equal(payload.items.length, 1);
  assert.deepEqual(payload.items[0], {
    id: item.id,
    productGroupId: 'pure-honey',
    selectedSize: '500g',
    quantity: 2,
  });
  assert.equal('price' in payload.items[0], false);
  assert.equal('tasteNotes' in payload.items[0], false);
});

test('rehydrateStoredCart loads v2 payloads, migrates legacy v1 payloads, detects price changes and missing SKUs', () => {
  const group = SHOP_PRODUCTS.find((p) => p.id === 'pure-honey');
  const live500 = resolveProductOption(group, '500g');

  // v2 reload
  const v2 = rehydrateStoredCart({
    version: 2,
    items: [{ id: live500.id, productGroupId: 'pure-honey', selectedSize: '500g', quantity: 2 }],
  });
  assert.equal(v2.items.length, 1);
  assert.equal(v2.items[0].price, live500.price);
  assert.equal(v2.items[0].quantity, 2);
  assert.equal(v2.priceChanges.length, 0);

  // legacy v1 with stale price, bee service, and missing SKU
  const v1 = rehydrateStoredCart([
    { id: live500.id, selectedSize: '500g', quantity: 1, price: live500.price + 25 },
    { id: 'bee-service-tier-1', quantity: 1, price: 3150 },
    { id: 'retired-sku-999', title: 'Retired Reserve', selectedSize: '250g', quantity: 1 },
  ]);
  assert.equal(v1.items.length, 1);
  assert.equal(v1.items[0].price, live500.price);
  assert.equal(v1.savedServiceWasRemoved, true);
  assert.equal(v1.priceChanges.length, 1);
  assert.equal(v1.priceChanges[0].previousPrice, live500.price + 25);
  assert.equal(v1.priceChanges[0].currentPrice, live500.price);
  assert.equal(v1.unavailableItems.length, 1);
  assert.equal(v1.unavailableItems[0].id, 'retired-sku-999');
});
