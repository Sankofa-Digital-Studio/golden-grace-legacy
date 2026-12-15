import React, { useEffect, useState } from 'react';
import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  X,
  Sparkles,
  Hexagon,
  Lock,
  CheckCircle2,
  MessageCircle,
  AlertCircle,
} from 'lucide-react';
import { WHATSAPP_NUMBER } from '../../../config/maintenance';
import { buildWhatsAppOrderUrl, createWhatsAppDraftRef } from '../../../utils/whatsapp-order';
import { openPaystackCheckout, buildPostCheckoutWhatsAppUrl } from '../../../utils/paystack';
import {
  FREE_SHIPPING_THRESHOLD,
  SA_PROVINCES,
  formatZar,
  retailCartSummary,
  toCents,
  validateDeliveryDetails,
} from '../../../utils/retail-checkout';

const DELIVERY_STORAGE_KEY = 'gg_delivery_details';

function readInitialDelivery() {
  if (typeof window === 'undefined') {
    return {
      name: '',
      email: '',
      mobile: '',
      street: '',
      suburb: '',
      town: '',
      province: 'Free State',
      postalCode: '',
      unit: '',
      instructions: '',
    };
  }

  try {
    const saved = JSON.parse(window.localStorage.getItem(DELIVERY_STORAGE_KEY) || '{}');
    const legacyEmail = window.localStorage.getItem('gg_customer_email') || '';
    const legacyMobile = window.localStorage.getItem('gg_customer_phone') || '';
    return {
      name: saved.name || '',
      email: saved.email || legacyEmail,
      mobile: saved.mobile || legacyMobile,
      street: saved.street || '',
      suburb: saved.suburb || '',
      town: saved.town || '',
      province: saved.province || 'Free State',
      postalCode: saved.postalCode || '',
      unit: saved.unit || '',
      instructions: saved.instructions || '',
    };
  } catch {
    return {
      name: '',
      email: '',
      mobile: '',
      street: '',
      suburb: '',
      town: '',
      province: 'Free State',
      postalCode: '',
      unit: '',
      instructions: '',
    };
  }
}

export const Cart = ({
  isOpen,
  onClose,
  cartItems: items = [],
  savedServiceWasRemoved = false,
  priceChanges = [],
  unavailableItems = [],
  onUpdateQuantity,
  onRemove,
  onClearCart,
}) => {
  const [delivery, setDelivery] = useState(readInitialDelivery);
  const [fieldErrors, setFieldErrors] = useState({});
  const [checkoutError, setCheckoutError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        onClose?.();
      }
    };

    if (isOpen) {
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    } else {
      document.body.style.overflow = 'unset';
      document.documentElement.style.overflow = 'unset';
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const {
    cartItems,
    subtotal,
    shipping,
    amountToFreeShipping,
    freeShippingPercent,
    total,
    canCheckout,
  } = retailCartSummary(items);

  const updateField = (field, value) => {
    setDelivery((prev) => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
    if (checkoutError) setCheckoutError('');
  };

  const persistDelivery = (normalized) => {
    try {
      window.localStorage.setItem(DELIVERY_STORAGE_KEY, JSON.stringify(normalized));
      window.localStorage.setItem('gg_customer_email', normalized.email);
      window.localStorage.setItem('gg_customer_phone', normalized.mobile);
    } catch {
      // Ignore storage quota errors
    }
  };

  const validateForAction = () => {
    if (!canCheckout) {
      setCheckoutError('Add at least one product before starting checkout.');
      return null;
    }

    const result = validateDeliveryDetails(delivery);
    if (!result.valid) {
      setFieldErrors(result.errors);
      setCheckoutError(
        result.errors.province ||
          'Please complete all required recipient and delivery address fields before continuing.'
      );
      return null;
    }

    setFieldErrors({});
    setCheckoutError('');
    persistDelivery(result.normalized);
    return result.normalized;
  };

  const handlePaystackCheckout = () => {
    const normalized = validateForAction();
    if (!normalized) return;

    setIsProcessing(true);
    const orderItems = [...cartItems];

    openPaystackCheckout({
      email: normalized.email,
      phone: normalized.mobile,
      amountInRands: total,
      items: orderItems,
      onSuccess: (paymentResult) => {
        setIsProcessing(false);
        setCompletedOrder({
          reference: paymentResult.reference,
          total,
          items: orderItems,
          email: normalized.email,
          mobile: normalized.mobile,
        });
        onClearCart?.();
      },
      onError: (message) => {
        setIsProcessing(false);
        setCheckoutError(message);
      },
      onClose: () => {
        setIsProcessing(false);
      },
    });
  };

  const handleWhatsAppCheckout = () => {
    const normalized = validateForAction();
    if (!normalized) return;

    const orderRef = createWhatsAppDraftRef();
    const deliveryArea = `${normalized.town}, ${normalized.province}, ${normalized.postalCode}`;
    const url = buildWhatsAppOrderUrl({
      number: WHATSAPP_NUMBER,
      cartItems,
      shipping,
      total,
      orderRef,
      deliveryArea,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleContinueShopping = () => {
    setCompletedOrder(null);
    onClose?.();
    if (typeof document !== 'undefined') {
      document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <>
      {/* 1. OVERLAY */}
      <div
        className={`fixed inset-0 z-[800] bg-black/80 backdrop-blur-sm transition-opacity duration-500 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      {/* 2. DRAWER */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Harvest Bag Drawer"
        className={`fixed top-0 right-0 h-full w-full md:w-[460px] bg-[#0a0a0a] border-l border-white/5 z-[900] shadow-2xl transition-transform duration-700 ease-in-out transform ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex flex-col h-full">
          {/* HEADER */}
          <div className="p-6 md:p-8 border-b border-white/5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <ShoppingBag className="text-amber-500" size={20} />
              <h2 className="text-white font-serif text-2xl">
                {completedOrder ? 'Payment Submitted' : 'Your Bag'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="Close bag"
              aria-label="Close bag"
              className="p-2 hover:bg-white/5 rounded-full text-gray-500 hover:text-white transition-all"
            >
              <X size={24} />
            </button>
          </div>

          {/* COMPLETED ORDER VIEW */}
          {completedOrder ? (
            <div className="flex-1 overflow-y-auto p-8 flex flex-col justify-between space-y-6">
              <div className="space-y-6 text-center pt-4">
                <div className="inline-flex p-4 rounded-full bg-amber-950/60 border border-amber-500/40 text-amber-400">
                  <CheckCircle2 size={48} />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-amber-400 block mb-1">
                    Payment Submitted — Awaiting Verification
                  </span>
                  <h3 className="text-2xl font-serif text-white">Order Reference Issued</h3>
                  <p className="text-xs text-gray-400 mt-2">
                    Reference:{' '}
                    <span className="font-mono text-amber-400 font-bold">
                      {completedOrder.reference}
                    </span>
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white/5 border border-white/10 text-left space-y-2 text-xs">
                  <div className="flex justify-between text-gray-400">
                    <span>Order Total</span>
                    <span className="text-white font-bold">{formatZar(completedOrder.total)}</span>
                  </div>
                  <div className="flex justify-between text-gray-400">
                    <span>Contact Email</span>
                    <span className="text-white truncate max-w-[200px]">
                      {completedOrder.email}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-400">
                    <span>Items Count</span>
                    <span className="text-white">
                      {completedOrder.items.reduce((acc, i) => acc + i.quantity, 0)} items
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-amber-500/5 border border-amber-500/20 text-xs text-gray-300 text-left leading-relaxed">
                  <p className="font-semibold text-amber-400 mb-1">Fulfilment Rule:</p>
                  Orders are packed and dispatched only once payment settles and is verified against
                  this reference.
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-white/5">
                <a
                  href={buildPostCheckoutWhatsAppUrl({
                    orderRef: completedOrder.reference,
                    total: completedOrder.total,
                    items: completedOrder.items,
                    email: completedOrder.email,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full bg-[#25D366] hover:bg-[#20ba5a] text-white py-4 rounded-2xl flex items-center justify-center gap-2 font-bold text-xs uppercase tracking-wider shadow-lg transition duration-300"
                >
                  <MessageCircle size={16} />
                  <span>Confirm Reference on WhatsApp</span>
                </a>

                <button
                  type="button"
                  onClick={handleContinueShopping}
                  className="w-full py-3.5 rounded-2xl text-xs font-semibold text-gray-400 hover:text-white border border-white/10 hover:bg-white/5 transition"
                >
                  Shop honey
                </button>
              </div>
            </div>
          ) : (
            <>
              {savedServiceWasRemoved && (
                <p className="px-6 py-3 text-xs text-amber-200 bg-amber-500/10 border-b border-amber-500/20">
                  Bee services from your saved bag are separate enquiries in the Bee Services
                  section. They do not affect your order or delivery fee.
                </p>
              )}
              {priceChanges.length > 0 && (
                <div className="px-6 py-3 text-xs text-amber-200 bg-amber-500/10 border-b border-amber-500/20">
                  Catalogue prices were refreshed for:{' '}
                  {priceChanges
                    .map(
                      (c) =>
                        `${c.title} (${c.selectedSize}: ${formatZar(c.previousPrice)} → ${formatZar(c.currentPrice)})`
                    )
                    .join(', ')}
                  . Review totals before checkout.
                </div>
              )}
              {unavailableItems.length > 0 && (
                <div className="px-6 py-3 text-xs text-rose-200 bg-rose-500/10 border-b border-rose-500/20">
                  Removed unavailable saved item(s):{' '}
                  {unavailableItems.map((u) => u.title).join(', ')}.
                </div>
              )}

              {/* GOAL GRADIENT: FREE DELIVERY PROGRESS METER */}
              {cartItems.length > 0 && (
                <div className="px-6 md:px-8 py-4 bg-amber-500/[0.04] border-b border-amber-500/15 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
                    {subtotal >= FREE_SHIPPING_THRESHOLD ? (
                      <span className="text-green-400 flex items-center gap-1.5">
                        <Sparkles size={12} className="text-amber-400" /> Free delivery unlocked!
                      </span>
                    ) : (
                      <span className="text-gray-300">
                        Add{' '}
                        <span className="text-amber-400 font-bold">
                          {formatZar(amountToFreeShipping)}
                        </span>{' '}
                        for free delivery (from R500)
                      </span>
                    )}
                    <span className="text-gray-500 font-mono text-[9px]">{freeShippingPercent}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-700 ease-out rounded-full ${
                        subtotal >= FREE_SHIPPING_THRESHOLD
                          ? 'bg-gradient-to-r from-amber-400 to-green-400 shadow-[0_0_10px_rgba(74,222,128,0.5)]'
                          : 'bg-gradient-to-r from-amber-600 via-amber-400 to-amber-500'
                      }`}
                      style={{ width: `${freeShippingPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* ITEM LIST & DELIVERY FORM */}
              <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6 no-scrollbar">
                {cartItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center space-y-6">
                    <div className="relative">
                      <div className="absolute inset-0 bg-amber-500/10 blur-2xl rounded-full" />
                      <Hexagon size={64} className="text-white/10 relative z-10" />
                    </div>
                    <div className="space-y-2">
                      <p className="text-white font-serif text-xl">Your bag is empty</p>
                      <p className="text-gray-400 text-xs leading-relaxed">
                        R75 delivery below R500. Free delivery from R500 inclusive.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleContinueShopping}
                      className="px-6 py-3 rounded-full bg-amber-500 text-black text-xs font-bold uppercase tracking-wider hover:bg-white transition-colors"
                    >
                      Shop honey
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-5">
                      {cartItems.map((item) => {
                        const lineAmount =
                          (toCents(item.price) * Math.max(0, Math.trunc(item.quantity))) / 100;
                        return (
                          <div
                            key={`${item.id}-${item.selectedSize}`}
                            className="flex gap-4 group animate-in fade-in slide-in-from-right-4 duration-500"
                          >
                            <div className="w-20 h-20 bg-white/5 rounded-2xl overflow-hidden border border-white/10 shrink-0 flex items-center justify-center">
                              <img
                                src={item.img}
                                alt={item.title}
                                className="w-full h-full object-contain p-2"
                              />
                            </div>

                            <div className="flex-1 space-y-1">
                              <div className="flex justify-between items-start">
                                <h4 className="text-white font-serif text-base leading-tight">
                                  {item.title}
                                </h4>
                                <button
                                  type="button"
                                  onClick={() => onRemove(item.id, item.selectedSize)}
                                  title={`Remove ${item.title} from bag`}
                                  aria-label={`Remove ${item.title} from bag`}
                                  className="text-gray-600 hover:text-red-500 transition-colors"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                              <p className="text-amber-500 text-[9px] font-black uppercase tracking-widest">
                                {item.selectedSize} • {item.vessel}
                              </p>

                              <div className="flex justify-between items-center pt-3">
                                <div className="flex items-center gap-3 bg-white/5 border border-white/10 rounded-full px-2.5 py-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateQuantity(
                                        item.id,
                                        item.selectedSize,
                                        item.quantity - 1
                                      )
                                    }
                                    aria-label={`Decrease quantity of ${item.title}`}
                                    className="text-gray-400 hover:text-white"
                                  >
                                    <Minus size={11} />
                                  </button>
                                  <span className="text-white text-xs font-bold w-4 text-center">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateQuantity(
                                        item.id,
                                        item.selectedSize,
                                        item.quantity + 1
                                      )
                                    }
                                    aria-label={`Increase quantity of ${item.title}`}
                                    className="text-gray-400 hover:text-white"
                                  >
                                    <Plus size={11} />
                                  </button>
                                </div>
                                <p className="text-white font-serif text-sm">
                                  {formatZar(lineAmount)}
                                </p>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* DELIVERY ADDRESS & CONTACT DETAILS */}
                    <div className="pt-4 border-t border-white/10 space-y-3">
                      <p className="text-[10px] uppercase font-bold tracking-widest text-amber-400">
                        Recipient &amp; Delivery Address
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            htmlFor="cart-name-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Full Name *
                          </label>
                          <input
                            id="cart-name-input"
                            type="text"
                            placeholder="Thabo Mokoena"
                            value={delivery.name}
                            onChange={(e) => updateField('name', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                          {fieldErrors.name && (
                            <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.name}</p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="cart-phone-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Mobile Number *
                          </label>
                          <input
                            id="cart-phone-input"
                            type="tel"
                            placeholder="079 430 1648"
                            value={delivery.mobile}
                            onChange={(e) => updateField('mobile', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                          {fieldErrors.mobile && (
                            <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.mobile}</p>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="cart-email-input"
                          className="text-[10px] text-gray-400 block mb-1"
                        >
                          Email Address (For Receipt &amp; Tracking) *
                        </label>
                        <input
                          id="cart-email-input"
                          type="email"
                          placeholder="yourname@domain.co.za"
                          value={delivery.email}
                          onChange={(e) => updateField('email', e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                        />
                        {fieldErrors.email && (
                          <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.email}</p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="cart-street-input"
                          className="text-[10px] text-gray-400 block mb-1"
                        >
                          Street Address *
                        </label>
                        <input
                          id="cart-street-input"
                          type="text"
                          placeholder="14 Jan Cilliers Street"
                          value={delivery.street}
                          onChange={(e) => updateField('street', e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                        />
                        {fieldErrors.street && (
                          <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.street}</p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            htmlFor="cart-unit-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Complex / Unit (Optional)
                          </label>
                          <input
                            id="cart-unit-input"
                            type="text"
                            placeholder="Unit 4"
                            value={delivery.unit}
                            onChange={(e) => updateField('unit', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="cart-suburb-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Suburb *
                          </label>
                          <input
                            id="cart-suburb-input"
                            type="text"
                            placeholder="Welkom Central"
                            value={delivery.suburb}
                            onChange={(e) => updateField('suburb', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                          {fieldErrors.suburb && (
                            <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.suburb}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label
                            htmlFor="cart-town-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Town / City *
                          </label>
                          <input
                            id="cart-town-input"
                            type="text"
                            placeholder="Virginia"
                            value={delivery.town}
                            onChange={(e) => updateField('town', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                          {fieldErrors.town && (
                            <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.town}</p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="cart-province-select"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Province *
                          </label>
                          <select
                            id="cart-province-select"
                            value={delivery.province}
                            onChange={(e) => updateField('province', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-[#121212] border border-white/10 text-white focus:outline-none focus:border-amber-500/60"
                          >
                            {SA_PROVINCES.map((prov) => (
                              <option key={prov} value={prov}>
                                {prov}
                              </option>
                            ))}
                          </select>
                          {fieldErrors.province && (
                            <p className="text-[10px] text-rose-400 mt-1">{fieldErrors.province}</p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor="cart-postal-input"
                            className="text-[10px] text-gray-400 block mb-1"
                          >
                            Postal Code *
                          </label>
                          <input
                            id="cart-postal-input"
                            type="text"
                            inputMode="numeric"
                            maxLength={4}
                            placeholder="9430"
                            value={delivery.postalCode}
                            onChange={(e) => updateField('postalCode', e.target.value)}
                            className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                          />
                          {fieldErrors.postalCode && (
                            <p className="text-[10px] text-rose-400 mt-1">
                              {fieldErrors.postalCode}
                            </p>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="cart-instructions-input"
                          className="text-[10px] text-gray-400 block mb-1"
                        >
                          Delivery Instructions (Optional)
                        </label>
                        <input
                          id="cart-instructions-input"
                          type="text"
                          placeholder="Gate code or security desk note"
                          value={delivery.instructions}
                          onChange={(e) => updateField('instructions', e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs bg-white/5 border border-white/10 text-white placeholder-gray-600 focus:outline-none focus:border-amber-500/60"
                        />
                      </div>

                      <p className="text-[10px] text-gray-500 leading-relaxed">
                        Street address stays private during WhatsApp order handoff. Regional
                        outposts in Lesotho require separate delivery confirmation.
                      </p>
                    </div>
                  </>
                )}
              </div>

              {/* FOOTER SUMMARY & CHECKOUT OPTIONS */}
              {cartItems.length > 0 && (
                <div className="p-6 md:p-8 bg-[#050505] border-t border-white/5 space-y-4">
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs text-gray-500 uppercase tracking-widest">
                      <span>Subtotal</span>
                      <span className="text-white">{formatZar(subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-500 uppercase tracking-widest">
                      <span>Delivery (South Africa)</span>
                      <span className={shipping === 0 ? 'text-green-500' : 'text-white'}>
                        {shipping === 0 ? 'Free (R500+)' : formatZar(shipping)}
                      </span>
                    </div>
                    <div className="flex justify-between text-base text-white font-serif pt-3 border-t border-white/5">
                      <span>Total</span>
                      <span className="text-amber-500">{formatZar(total)}</span>
                    </div>
                  </div>

                  {checkoutError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2"
                    >
                      <AlertCircle size={14} className="shrink-0 mt-0.5" />
                      <span>{checkoutError}</span>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={handlePaystackCheckout}
                      disabled={isProcessing || !canCheckout}
                      className="w-full bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 hover:from-amber-400 hover:to-amber-300 disabled:opacity-50 text-slate-950 py-4 rounded-2xl flex flex-col items-center justify-center transition-all duration-300 active:scale-98 shadow-xl shadow-amber-500/10 font-bold"
                    >
                      <div className="flex items-center gap-2 text-xs uppercase tracking-wider">
                        <Lock size={13} />
                        <span>Pay {formatZar(total)} with Paystack</span>
                      </div>
                      <span className="text-[9px] font-normal tracking-wide text-slate-900/80 mt-0.5">
                        Card • Apple Pay • Instant EFT (Capitec, Nedbank, FNB, Absa)
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleWhatsAppCheckout}
                      disabled={!canCheckout}
                      title="Send this itemised order request to Golden Grace Honey on WhatsApp"
                      className="w-full bg-white/5 hover:bg-white/10 disabled:opacity-50 text-gray-300 hover:text-white py-3 rounded-2xl flex items-center justify-center gap-2 transition-all border border-white/10 text-xs font-semibold uppercase tracking-wider"
                    >
                      <MessageCircle size={15} className="text-[#25D366]" />
                      <span>Order via WhatsApp Concierge</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
};

export default Cart;
