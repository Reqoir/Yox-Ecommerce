'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Lock, CreditCard, Banknote, ArrowRight, AlertCircle } from 'lucide-react';
import { useCartStore } from '@/store/useCartStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useCheckoutStore } from '@/store/useCheckoutStore';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { DEFAULT_STORE_CONFIG } from '@/api/admin/settings';
import { useSearchParams, useRouter } from 'next/navigation';
import { ordersApi } from '@/lib/api/orders';
import { cartApi } from '@/lib/api/cart';
import { paymentsApi } from '@/lib/api/payments';
import { loadRazorpayScript } from '@/lib/razorpay';
import { PaymentProcessingOverlay } from '@/components/features/checkout/payment-processing-overlay';
import { toast } from 'sonner';

export function CheckoutSummaryPanel() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isFromCart = searchParams?.get('fromCart') === '1' || searchParams?.get('cart') === '1';

  const { items: cartItems, getSubtotal, getSavingsTotal, getItemCount, clearCart } = useCartStore();
  const { config, getShippingFee } = useStoreSettingsStore();
  const {
    addresses,
    selectedAddressId,
    paymentMethod,
    setOrderSuccess,
    directBuyItem,
    setDirectBuyItem,
    setCompletingOrderId,
  } = useCheckoutStore();
  const { user } = useAuthStore();
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingOverlay, setIsLoadingOverlay] = useState(false);

  const isDirectCheckout = Boolean(directBuyItem && !isFromCart);

  const userRole = (user as any)?.role || user?.roleId || '';
  const userRoleUpper = typeof userRole === 'string' ? userRole.toUpperCase() : '';
  const isAdmin = userRoleUpper.includes('ADMIN') || (user?.permissions || []).includes('*');
  const isMaintenance = Boolean(config.maintenanceMode);

  const subtotal = (isDirectCheckout && directBuyItem)
    ? directBuyItem.price * directBuyItem.quantity
    : getSubtotal();

  const savings = (isDirectCheckout && directBuyItem)
    ? (directBuyItem.comparePrice && directBuyItem.comparePrice > directBuyItem.price
        ? (directBuyItem.comparePrice - directBuyItem.price) * directBuyItem.quantity
        : 0)
    : getSavingsTotal();

  const itemCount = (isDirectCheckout && directBuyItem)
    ? directBuyItem.quantity
    : getItemCount();

  // Make sure the server cart (which orders are priced from) matches the bag once per visit
  const [cartSyncDone, setCartSyncDone] = useState(false);
  const cartSynced = isDirectCheckout || cartSyncDone;
  useEffect(() => {
    if (isDirectCheckout) return;
    let cancelled = false;
    useCartStore
      .getState()
      .syncWithServer()
      .finally(() => {
        if (!cancelled) setCartSyncDone(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isDirectCheckout]);

  const quoteKey = useMemo(
    () =>
      isDirectCheckout && directBuyItem
        ? ['direct', directBuyItem.variantId || directBuyItem.id, directBuyItem.quantity]
        : ['cart', ...cartItems.map((i) => `${i.variantId || i.id}:${i.quantity}`)],
    [isDirectCheckout, directBuyItem, cartItems]
  );

  // Authoritative server quote: exactly what COD / Razorpay will charge
  const {
    data: quote,
    isFetching: isQuoteLoading,
    error: quoteError,
    refetch: refetchQuote,
  } = useQuery({
    queryKey: ['checkout-quote', ...quoteKey],
    queryFn: () =>
      cartApi.getCheckoutQuote(
        isDirectCheckout && directBuyItem
          ? { variantId: directBuyItem.variantId || directBuyItem.id, quantity: directBuyItem.quantity }
          : null
      ),
    enabled: cartSynced && Boolean(user) && itemCount > 0,
    retry: false,
    staleTime: 15 * 1000,
  });

  const quoteErrorMessage = quoteError
    ? (quoteError as { response?: { data?: { message?: string } } })?.response?.data?.message ||
      'Unable to verify current prices. Please refresh.'
    : null;

  // Prefer server figures; fall back to the bag's own figures + store shipping/tax rules while loading
  const fallbackShipping = itemCount > 0 ? getShippingFee(subtotal) : 0;
  const taxRatePercent = quote?.taxRatePercent ?? (Number(config.taxRatePercent) || 0);
  const quoteTaxRates = quote?.items
    .map((item) => item.taxRatePercent ?? quote.taxRatePercent ?? 0)
    .filter((rate, index, rates) => rates.indexOf(rate) === index) ?? [];
  const hasMixedTaxRates = quoteTaxRates.length > 1;
  const taxRateLabel = hasMixedTaxRates ? 'varies by product' : `${quoteTaxRates[0] ?? taxRatePercent}%`;
  const isTaxInclusive = quote ? quote.isTaxInclusive : Boolean(config.isTaxInclusive);
  const fallbackTax = isTaxInclusive
    ? 0
    : Number(((subtotal * taxRatePercent) / 100).toFixed(2));
  const mrpTotal = quote ? quote.subtotal : subtotal + savings;
  const discountTotal = quote ? quote.discount : savings;
  const taxAmount = quote ? quote.tax : fallbackTax;
  const includedTaxAmount =
    quote?.includedTaxAmount ??
    (isTaxInclusive && taxRatePercent > 0
      ? Number((((Math.max(0, mrpTotal - discountTotal)) * taxRatePercent) / (100 + taxRatePercent)).toFixed(2))
      : taxAmount);
  const shippingFee = quote ? quote.shippingCharge : fallbackShipping;
  const grandTotal = quote ? quote.totalAmount : subtotal + fallbackShipping + fallbackTax;
  const displayItemCount = quote ? quote.totalItems : itemCount;
  const effectiveCodEnabled = quote ? quote.codEnabled : Boolean(config.codEnabled);
  const effectiveCodMaxLimit = quote ? quote.codMaxLimit : Number(config.codMaxLimit) || 0;
  const isCodAllowed = effectiveCodEnabled && grandTotal <= effectiveCodMaxLimit;
  const formatRs = (n: number) =>
    n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId);

  const handlePlaceOrder = async () => {
    if (isMaintenance) {
      toast.error('Store maintenance is currently active. Order placement is temporarily suspended.');
      return;
    }

    if (!selectedAddress) {
      toast.error('Please select or add a delivery address first');
      return;
    }

    if (itemCount === 0) {
      toast.error(isDirectCheckout ? 'No item selected for purchase' : 'Your shopping cart is empty');
      return;
    }

    setIsProcessing(true);

    const shippingAddressSnapshot = {
      fullName: selectedAddress.fullName,
      phone: selectedAddress.phone,
      streetAddress: `${(selectedAddress as any).streetAddress || (selectedAddress as any).street || ''}${((selectedAddress as any).landmark) ? `, ${(selectedAddress as any).landmark}` : ''}`,
      landmark: (selectedAddress as any).landmark || '',
      city: selectedAddress.city,
      state: selectedAddress.state,
      country: selectedAddress.country || 'India',
      postalCode: (selectedAddress as any).pincode || (selectedAddress as any).zipCode || '400001',
    };

    const directBuyPayload = isDirectCheckout && directBuyItem ? {
      variantId: directBuyItem.variantId || directBuyItem.id,
      quantity: directBuyItem.quantity,
    } : undefined;

    // ──────────────────────────────────────────────────────────────────────────
    // FLOW 1: RAZORPAY ONLINE PAYMENT
    // ──────────────────────────────────────────────────────────────────────────
    if (paymentMethod === 'RAZORPAY') {
      let rzpInstance: any = null;

      const forceCloseRazorpay = () => {
        try {
          if (rzpInstance && typeof rzpInstance.close === 'function') {
            rzpInstance.close();
          }
        } catch {}
        if (typeof document !== 'undefined') {
          const elements = document.querySelectorAll('.razorpay-container, iframe[name^="razorpay"]');
          elements.forEach((el) => {
            try {
              el.remove();
            } catch {}
          });
          document.body.style.overflow = '';
        }
      };

      try {
        const isScriptLoaded = await loadRazorpayScript();
        if (!isScriptLoaded) {
          throw new Error('Razorpay SDK failed to load. Please check your internet connection and try again.');
        }

        // 1. Authoritative order initialization on server (only button spinner shows)
        const rzpInitData = await paymentsApi.createRazorpayOrder({
          shippingAddress: shippingAddressSnapshot,
          addressId: selectedAddress.id,
          directBuyItem: directBuyPayload,
          ...(quote ? { expectedTotalAmount: quote.totalAmount, expectedShippingCharge: quote.shippingCharge } : {}),
        });

        // 2. Configure and Open Razorpay Checkout Popup
        const options = {
          key: rzpInitData.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
          amount: rzpInitData.amount,
          currency: rzpInitData.currency || 'INR',
          name: "YOX Men's Fashion",
          description: `Order #${rzpInitData.orderNumber}`,
          order_id: rzpInitData.razorpayOrderId,
          prefill: {
            name: user?.fullName || selectedAddress.fullName,
            email: user?.email || '',
            contact: selectedAddress.phone || user?.phone || '',
          },
          theme: {
            color: '#1A2E4C',
          },
          modal: {
            ondismiss: () => {
              setIsProcessing(false);
              setIsLoadingOverlay(false);
              // Cleanly fail order & restore stock on backend so no duplicate/ghost order remains
              paymentsApi.recordPaymentFailure({
                orderId: rzpInitData.orderId,
                reason: 'Customer cancelled or closed payment popup without completing payment',
              });
              if (isDirectCheckout) {
                toast.info('Payment was cancelled. You can retry checkout anytime.');
              } else {
                toast.info('Payment was cancelled. Your items remain saved in your bag.');
              }
            },
          },
          handler: async (response: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) => {
            // STEP A: Automatically and immediately close the Razorpay modal
            forceCloseRazorpay();

            // STEP B: Show minimal YOX spinner loading animation during verification
            setIsLoadingOverlay(true);

            try {
              // 3. Cryptographic Signature Verification on Backend
              const verifiedOrder = await paymentsApi.verifyRazorpayPayment({
                orderId: rzpInitData.orderId,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              });

              // Delivery date estimation
              const deliveryDays = config.estimatedDeliveryDaysMax || 4;
              const deliveryDate = new Date();
              deliveryDate.setDate(deliveryDate.getDate() + deliveryDays);
              const formattedDate = deliveryDate.toLocaleDateString('en-US', {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              });

              // Mark the hand-off first so the checkout page shows a "finalizing" screen
              // instead of flashing the empty-cart state while we redirect.
              setCompletingOrderId(verifiedOrder.orderNumber || rzpInitData.orderId);

              if (isDirectCheckout) {
                setDirectBuyItem(null);
              } else {
                clearCart();
              }

              setOrderSuccess(true, {
                orderId: verifiedOrder.orderNumber,
                total: verifiedOrder.totalAmount,
                paymentMethod: 'RAZORPAY',
                deliveryDate: formattedDate,
                itemCount: verifiedOrder.items?.length || itemCount,
              });

              // Brief pause with the spinner before redirect
              await new Promise((r) => setTimeout(r, 600));

              // STEP D: Redirect to Payment Success Page
              router.push(`/order-success?orderId=${verifiedOrder.orderNumber}`);
            } catch (verifyError: any) {
              console.error('Payment verification failed:', verifyError);
              const msg = verifyError?.response?.data?.message || 'Payment verification failed.';

              paymentsApi.recordPaymentFailure({
                orderId: rzpInitData.orderId,
                razorpayPaymentId: response.razorpay_payment_id,
                reason: msg,
              });

              await new Promise((r) => setTimeout(r, 600));
              router.push(`/order-failed?orderId=${rzpInitData.orderNumber}&paymentId=${response.razorpay_payment_id}&reason=${encodeURIComponent(msg)}${isDirectCheckout ? '&buyNow=1' : ''}`);
            } finally {
              setIsProcessing(false);
            }
          },
        };

        rzpInstance = new window.Razorpay(options);

        // On Payment Failed: Automatically close Razorpay panel -> show spinner -> redirect to failure page
        rzpInstance.on('payment.failed', async (response: any) => {
          setIsProcessing(false);
          forceCloseRazorpay();
          setIsLoadingOverlay(true);

          const reason = response?.error?.description || 'Payment was declined by your bank or UPI app.';
          paymentsApi.recordPaymentFailure({
            orderId: rzpInitData.orderId,
            razorpayPaymentId: response?.error?.metadata?.payment_id || '',
            reason: reason,
          });

          await new Promise((r) => setTimeout(r, 600));
          router.push(`/order-failed?orderId=${rzpInitData.orderNumber}&paymentId=${response?.error?.metadata?.payment_id || ''}&reason=${encodeURIComponent(reason)}${isDirectCheckout ? '&buyNow=1' : ''}`);
        });

        // Open Razorpay Popup
        rzpInstance.open();
        setIsProcessing(false);
      } catch (error: any) {
        setIsProcessing(false);
        setIsLoadingOverlay(false);
        console.error('Razorpay initialization failed:', error);
        if (error?.response?.status === 409) {
          refetchQuote();
        }
        const msg = error?.response?.data?.message || error?.message || 'Failed to initialize payment. Please try again.';
        toast.error(msg);
      }
      return;
    }

    if (paymentMethod === 'COD' && !isCodAllowed) {
      toast.error(
        !effectiveCodEnabled
          ? 'Cash on Delivery is currently disabled. Please choose an online payment method.'
          : `Cash on Delivery is unavailable for orders above ₹${effectiveCodMaxLimit.toLocaleString('en-IN')}. Please choose an online payment method.`
      );
      setIsProcessing(false);
      return;
    }

    // ──────────────────────────────────────────────────────────────────────────
    // FLOW 2: CASH ON DELIVERY (COD)
    // ──────────────────────────────────────────────────────────────────────────
    try {
      setIsLoadingOverlay(true);

      const orderPayload: any = {
        shippingAddress: shippingAddressSnapshot,
        paymentMethod: paymentMethod,
        directBuyItem: directBuyPayload,
        ...(quote ? { expectedTotalAmount: quote.totalAmount, expectedShippingCharge: quote.shippingCharge } : {}),
      };

      const order = await ordersApi.placeOrder(orderPayload);

      // Delivery date estimation based on store settings
      const deliveryDays = config.estimatedDeliveryDaysMax || 4;
      const deliveryDate = new Date();
      deliveryDate.setDate(deliveryDate.getDate() + deliveryDays);
      const formattedDate = deliveryDate.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });

      // Mark the hand-off first so the checkout page shows a "finalizing" screen
      // instead of flashing the empty-cart state while we redirect.
      setCompletingOrderId(order?.orderNumber || 'pending');

      // Clear only if normal cart checkout! For direct buy, keep customer's cart intact!
      if (isDirectCheckout) {
        setDirectBuyItem(null);
      } else {
        clearCart();
      }

      // Set order success details with authoritative backend values
      setOrderSuccess(true, {
        orderId: order?.orderNumber || `YOX-${Math.floor(100000 + Math.random() * 900000)}`,
        total: order?.totalAmount || grandTotal,
        paymentMethod: paymentMethod,
        deliveryDate: formattedDate,
        itemCount: order?.items?.length || itemCount,
      });

      toast.success('Order placed successfully!');
      
      // Redirect to dedicated YOX Order Success Page
      router.push(`/order-success?orderId=${order.orderNumber}`);
    } catch (error: any) {
      setIsLoadingOverlay(false);
      console.error('Order placement failed:', error);
      if (error?.response?.status === 409) {
        refetchQuote();
      }
      const msg = error?.response?.data?.message || error?.response?.data?.error || 'Failed to complete order placement. Please check your login status or try again.';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="w-full bg-white border border-gray-200 p-6 lg:sticky lg:top-24">
      <h3 className="text-base font-bold text-gray-900 mb-4 pb-3 border-b border-gray-200">
        Payment Details
      </h3>

      {/* Selected Address Preview */}
      {selectedAddress ? (
        <div className="bg-white border border-gray-200 rounded p-3 mb-5 text-xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block mb-1">
            Shipping To
          </span>
          <p className="font-bold text-gray-900">{selectedAddress.fullName}</p>
          <p className="text-gray-600 truncate">{(selectedAddress as any).streetAddress || (selectedAddress as any).street || ''}, {selectedAddress.city}</p>
          <p className="text-gray-500 font-medium">Pin: {(selectedAddress as any).pincode || (selectedAddress as any).zipCode || ''}</p>
        </div>
      ) : (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded p-3 mb-5 text-xs font-semibold">
          ⚠️ Please select a delivery address
        </div>
      )}

      {/* Pricing Breakdown */}
      <div className="space-y-3 text-xs mb-6">
        <div className="flex justify-between text-gray-600">
          <span>Total MRP ({displayItemCount} {displayItemCount === 1 ? 'item' : 'items'})</span>
          <span className="font-bold text-gray-900">₹{formatRs(mrpTotal)}</span>
        </div>

        {discountTotal > 0 && (
          <div className="flex justify-between text-emerald-600 font-medium">
            <span>Discount</span>
            <span className="font-bold">-₹{formatRs(discountTotal)}</span>
          </div>
        )}

        {!isTaxInclusive && taxAmount > 0 ? (
          <div className="flex justify-between text-gray-600">
            <span>GST ({taxRateLabel})</span>
            <span className="font-bold text-gray-900">₹{formatRs(taxAmount)}</span>
          </div>
        ) : isTaxInclusive && includedTaxAmount > 0 ? (
          <div className="flex justify-between text-gray-500">
            <span>GST included ({taxRateLabel})</span>
            <span className="font-semibold text-gray-700">₹{formatRs(includedTaxAmount)}</span>
          </div>
        ) : null}

        <div className="flex justify-between text-gray-600">
          <span>Delivery Charge</span>
          {shippingFee === 0 ? (
            <span className="font-bold text-emerald-600 uppercase">FREE</span>
          ) : (
            <span className="font-bold text-gray-900">₹{shippingFee}</span>
          )}
        </div>

        <div className="pt-3 border-t border-gray-200 flex justify-between items-baseline">
          <span className="text-sm font-bold text-gray-900">Total Payable</span>
          <div className="text-right">
            <span className="text-xl font-bold text-gray-900">₹{formatRs(grandTotal)}</span>
            <p className="text-[10px] text-gray-400">
              {isQuoteLoading
                ? 'Verifying latest prices…'
                : !isTaxInclusive && taxAmount > 0
                  ? `Includes GST (₹${formatRs(taxAmount)})`
                  : 'GST included in product prices'}
            </p>
          </div>
        </div>
      </div>

      {quoteErrorMessage && !isQuoteLoading && (
        <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700 flex items-start gap-2">
          <AlertCircle size={15} className="text-red-600 mt-0.5 shrink-0" />
          <span>{quoteErrorMessage}</span>
        </div>
      )}

      {/* Maintenance Notice */}
      {isMaintenance && (
        <div className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800 flex items-start gap-2">
          <AlertCircle size={15} className="text-amber-600 mt-0.5 shrink-0" />
          <span>Checkout is currently paused for scheduled maintenance.</span>
        </div>
      )}

      {/* Dynamic CTA Button */}
      <button
        onClick={handlePlaceOrder}
        disabled={
          isProcessing ||
          !selectedAddress ||
          itemCount === 0 ||
          isMaintenance ||
          !cartSynced ||
          isQuoteLoading ||
          (paymentMethod === 'COD' && !isCodAllowed)
        }
        className="w-full flex items-center justify-center gap-2 bg-[#1A2E4C] hover:bg-[#132238] text-white text-xs font-bold tracking-wider py-4 rounded transition-colors shadow-sm mb-4 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isMaintenance ? (
          <span>CHECKOUT TEMPORARILY PAUSED</span>
        ) : isProcessing ? (
          <span>PROCESSING ORDER...</span>
        ) : paymentMethod === 'RAZORPAY' ? (
          <>
            <CreditCard size={16} />
            <span>PAY ₹{formatRs(grandTotal)} WITH RAZORPAY</span>
          </>
        ) : (
          <>
            <Banknote size={16} />
            <span>PLACE ORDER (COD)</span>
          </>
        )}
      </button>

      {/* Trust Badge */}
      <div className="flex items-center justify-center gap-2 text-[11px] text-gray-500 font-medium">
        <Lock size={14} className="text-emerald-600" />
        <span>Safe & Encrypted Transactions</span>
      </div>

      {/* Full-Screen Minimalist YOX Loading Spinner */}
      <PaymentProcessingOverlay isOpen={isLoadingOverlay} />
    </div>
  );
}
