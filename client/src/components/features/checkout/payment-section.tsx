'use client';

import React, { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { CreditCard, Banknote, ShieldCheck, CheckCircle2, Lock } from 'lucide-react';
import { useCheckoutStore } from '@/store/useCheckoutStore';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { useCartStore } from '@/store/useCartStore';
import { useAuthStore } from '@/store/useAuthStore';
import { cartApi } from '@/lib/api/cart';

export function PaymentSection() {
  const searchParams = useSearchParams();
  const isFromCart = searchParams?.get('fromCart') === '1' || searchParams?.get('cart') === '1';

  const { paymentMethod, setPaymentMethod, directBuyItem } = useCheckoutStore();
  const { config, fetchSettings, getShippingFee } = useStoreSettingsStore();
  const { items: cartItems, getSubtotal, getItemCount } = useCartStore();
  const { user } = useAuthStore();

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const isDirectCheckout = Boolean(directBuyItem && !isFromCart);
  const baseSubtotal = isDirectCheckout && directBuyItem
    ? directBuyItem.price * directBuyItem.quantity
    : getSubtotal();
  const itemCount = isDirectCheckout && directBuyItem ? directBuyItem.quantity : getItemCount();

  const quoteKey = useMemo(
    () =>
      isDirectCheckout && directBuyItem
        ? ['direct', directBuyItem.variantId || directBuyItem.id, directBuyItem.quantity]
        : ['cart', ...cartItems.map((i) => `${i.variantId || i.id}:${i.quantity}`)],
    [isDirectCheckout, directBuyItem, cartItems]
  );

  const { data: quote } = useQuery({
    queryKey: ['checkout-quote', ...quoteKey],
    queryFn: () =>
      cartApi.getCheckoutQuote(
        isDirectCheckout && directBuyItem
          ? { variantId: directBuyItem.variantId || directBuyItem.id, quantity: directBuyItem.quantity }
          : null
      ),
    enabled: Boolean(user) && itemCount > 0,
    retry: false,
    staleTime: 15 * 1000,
  });

  const fallbackShipping = itemCount > 0 ? getShippingFee(baseSubtotal) : 0;
  const fallbackTax = config.isTaxInclusive
    ? 0
    : Number(((baseSubtotal * (Number(config.taxRatePercent) || 0)) / 100).toFixed(2));
  const effectivePayable = quote ? quote.totalAmount : baseSubtotal + fallbackShipping + fallbackTax;
  const effectiveCodEnabled = quote ? quote.codEnabled : Boolean(config.codEnabled);
  const effectiveCodMaxLimit = quote ? quote.codMaxLimit : Number(config.codMaxLimit) || 0;

  const isOverCodLimit = effectivePayable > effectiveCodMaxLimit;
  const isCodAllowed = effectiveCodEnabled && !isOverCodLimit;

  // If currently selected payment method is COD but COD is disallowed, switch to online payment
  useEffect(() => {
    if (paymentMethod === 'COD' && !isCodAllowed) {
      setPaymentMethod('RAZORPAY');
    }
  }, [paymentMethod, isCodAllowed, setPaymentMethod]);

  return (
    <div className="w-full bg-white border border-gray-200 p-5 lg:p-6 mb-6">
      <div className="flex items-center gap-3 mb-5 pb-4 border-b border-gray-100">
        <div className="w-8 h-8 bg-black text-white flex items-center justify-center font-bold text-sm shrink-0">
          2
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-bold text-gray-900 leading-tight">Payment</h2>
          <p className="text-xs text-gray-500">Choose how you want to pay</p>
        </div>
      </div>

      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setPaymentMethod('RAZORPAY')}
          className={`w-full text-left border p-4 transition-colors ${
            paymentMethod === 'RAZORPAY'
              ? 'border-black bg-[#F8F7F4]'
              : 'border-gray-200 bg-white hover:border-gray-400'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-black text-white flex items-center justify-center shrink-0">
              <CreditCard size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-sm text-gray-900">Pay online</span>
                <span className="bg-[#E5DCC5] text-gray-900 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider">
                  Recommended
                </span>
              </div>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                UPI, cards, net banking, and wallets through Razorpay.
              </p>
              {paymentMethod === 'RAZORPAY' && (
                <div className="mt-3 pt-3 border-t border-gray-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] text-gray-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock size={12} />
                    256-bit encrypted checkout
                  </span>
                  <span className="flex flex-wrap gap-1.5 font-semibold">
                    <span className="px-2 py-0.5 bg-white border border-gray-200">UPI</span>
                    <span className="px-2 py-0.5 bg-white border border-gray-200">Cards</span>
                    <span className="px-2 py-0.5 bg-white border border-gray-200">Net banking</span>
                  </span>
                </div>
              )}
            </div>
            {paymentMethod === 'RAZORPAY' && (
              <CheckCircle2 size={18} className="text-black shrink-0 mt-1" />
            )}
          </div>
        </button>

        <button
          type="button"
          disabled={!isCodAllowed}
          onClick={() => {
            if (isCodAllowed) setPaymentMethod('COD');
          }}
          className={`w-full text-left border p-4 transition-colors ${
            !isCodAllowed
              ? 'opacity-60 bg-gray-50 border-gray-200 cursor-not-allowed'
              : paymentMethod === 'COD'
              ? 'border-black bg-[#F8F7F4]'
              : 'border-gray-200 bg-white hover:border-gray-400'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 flex items-center justify-center shrink-0 ${isCodAllowed ? 'bg-black text-white' : 'bg-gray-300 text-white'}`}>
              <Banknote size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-sm text-gray-900">Cash on delivery</span>
                {!effectiveCodEnabled ? (
                  <span className="bg-gray-200 text-gray-700 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider">
                    Unavailable
                  </span>
                ) : isOverCodLimit ? (
                  <span className="bg-[#E5DCC5] text-gray-900 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider">
                    Over limit
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                {!effectiveCodEnabled
                  ? 'Cash on Delivery is currently disabled. Please choose an online payment method.'
                  : isOverCodLimit
                  ? `Cash on Delivery is unavailable for orders above ${config.currencySymbol || '₹'}${effectiveCodMaxLimit.toLocaleString('en-IN')}. Please choose an online payment method.`
                  : 'Pay cash when the order arrives. Keep the exact amount ready.'}
              </p>
            </div>
            {paymentMethod === 'COD' && isCodAllowed && (
              <CheckCircle2 size={18} className="text-black shrink-0 mt-1" />
            )}
          </div>
        </button>
      </div>

      <p className="mt-4 flex items-start gap-2 text-[11px] text-gray-500 leading-relaxed">
        <ShieldCheck size={14} className="shrink-0 mt-0.5" />
        <span>Your payment is confirmed before the order is placed. YOX never stores card details.</span>
      </p>
    </div>
  );
}
