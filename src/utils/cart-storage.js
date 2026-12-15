import { SHOP_PRODUCTS, resolveProductOption } from '../data/shop-products.js';
import { isServiceEnquiry } from './retail-checkout.js';

export const CART_STORAGE_KEY = 'golden-grace-cart';
export const CART_STORAGE_VERSION = 2;

export function serializeCartForStorage(items) {
  const safeItems = Array.isArray(items)
    ? items
        .filter(
          (item) =>
            item &&
            item.id &&
            !isServiceEnquiry(item) &&
            Math.trunc(Number(item.quantity) || 0) > 0
        )
        .map((item) => ({
          id: item.id,
          ...(item.productGroupId ? { productGroupId: item.productGroupId } : {}),
          selectedSize: item.selectedSize || item.sizes?.[0] || '',
          quantity: Math.trunc(Number(item.quantity)),
        }))
    : [];

  return {
    version: CART_STORAGE_VERSION,
    items: safeItems,
  };
}

function findLiveLineItem(savedEntry, catalogProducts) {
  const groupId = savedEntry.productGroupId;
  if (groupId) {
    const group = catalogProducts.find((product) => product.id === groupId);
    if (group) {
      return resolveProductOption(group, savedEntry.selectedSize);
    }
  }

  for (const product of catalogProducts) {
    if (product.id === savedEntry.id) {
      return resolveProductOption(product, savedEntry.selectedSize || product.sizes?.[0]);
    }
    if (Array.isArray(product.options)) {
      const matchedOption = product.options.find((opt) => opt.id === savedEntry.id);
      if (matchedOption) {
        return resolveProductOption(product, savedEntry.selectedSize || matchedOption.size);
      }
    }
  }

  return null;
}

export function rehydrateStoredCart(rawData, catalogProducts = SHOP_PRODUCTS) {
  const rawItems = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object' && Array.isArray(rawData.items)
      ? rawData.items
      : [];

  let savedServiceWasRemoved = false;
  const priceChanges = [];
  const unavailableItems = [];
  const items = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    if (isServiceEnquiry(entry)) {
      savedServiceWasRemoved = true;
      continue;
    }

    const quantity = Math.trunc(Number(entry.quantity) || 0);
    if (quantity <= 0) continue;

    try {
      const liveItem = findLiveLineItem(entry, catalogProducts);
      if (!liveItem || isServiceEnquiry(liveItem)) {
        unavailableItems.push({
          id: entry.id || 'unknown',
          title: entry.title || entry.id || 'Saved item',
          selectedSize: entry.selectedSize || '',
        });
        continue;
      }

      if (
        Number.isFinite(Number(entry.price)) &&
        Math.round(Number(entry.price) * 100) !== Math.round(Number(liveItem.price) * 100)
      ) {
        priceChanges.push({
          id: liveItem.id,
          title: liveItem.title,
          selectedSize: liveItem.selectedSize,
          previousPrice: Number(entry.price),
          currentPrice: liveItem.price,
        });
      }

      items.push({ ...liveItem, quantity });
    } catch {
      unavailableItems.push({
        id: entry.id || 'unknown',
        title: entry.title || entry.id || 'Saved item',
        selectedSize: entry.selectedSize || '',
      });
    }
  }

  return {
    items,
    savedServiceWasRemoved,
    priceChanges,
    unavailableItems,
  };
}
