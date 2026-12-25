import { createContext, useContext, useEffect, useState } from 'react';

import { resolveProductOption } from '../data/shop-products';
import { isServiceEnquiry } from '../utils/retail-checkout';
import {
  CART_STORAGE_KEY,
  rehydrateStoredCart,
  serializeCartForStorage,
} from '../utils/cart-storage';

const CartContext = createContext();

const readInitialCartState = () => {
  if (typeof window === 'undefined') {
    return {
      items: [],
      savedServiceWasRemoved: false,
      priceChanges: [],
      unavailableItems: [],
    };
  }

  try {
    const storedCart = window.localStorage.getItem(CART_STORAGE_KEY);
    const parsedCart = storedCart ? JSON.parse(storedCart) : [];
    return rehydrateStoredCart(parsedCart);
  } catch {
    return {
      items: [],
      savedServiceWasRemoved: false,
      priceChanges: [],
      unavailableItems: [],
    };
  }
};

const isSameLineItem = (item, id, selectedSize) =>
  item.id === id && item.selectedSize === selectedSize;

export const CartProvider = ({ children }) => {
  const [initialState] = useState(readInitialCartState);
  const [cart, setCart] = useState(() => initialState.items);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(serializeCartForStorage(cart)));
    } catch {
      // A blocked or full storage quota must not break ordering.
    }
  }, [cart]);

  const addToCart = (product, selectedSize = product.sizes?.[0]) => {
    if (isServiceEnquiry(product)) return false;
    const lineItem = resolveProductOption(product, selectedSize);
    if (isServiceEnquiry(lineItem)) return false;

    setCart((prev) => {
      const exists = prev.find((item) => isSameLineItem(item, lineItem.id, selectedSize));

      if (exists) {
        return prev.map((item) =>
          isSameLineItem(item, lineItem.id, selectedSize)
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }

      return [...prev, { ...lineItem, quantity: 1 }];
    });
    return true;
  };

  const updateQuantity = (id, selectedSize, quantity) => {
    setCart((prev) =>
      prev
        .map((item) =>
          isSameLineItem(item, id, selectedSize)
            ? { ...item, quantity: Math.max(0, quantity) }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const removeFromCart = (id, selectedSize) => {
    setCart((prev) => prev.filter((item) => !isSameLineItem(item, id, selectedSize)));
  };

  const clearCart = () => setCart([]);

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        savedServiceWasRemoved: initialState.savedServiceWasRemoved,
        priceChanges: initialState.priceChanges,
        unavailableItems: initialState.unavailableItems,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => useContext(CartContext);
