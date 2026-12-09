'use client';

import React, { useEffect, useState, Suspense, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AddressSection } from '@/components/features/checkout/address-section';
import { PaymentSection } from '@/components/features/checkout/payment-section';
import { OrderItemsReview } from '@/components/features/checkout/order-items-review';
import { CheckoutSummaryPanel } from '@/components/features/checkout/checkout-summary-panel';
import { OrderSuccessModal } from '@/components/features/checkout/order-success-modal';
import { useCartStore } from '@/store/useCartStore';
import { useCheckoutStore } from '@/store/useCheckoutStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { ShieldCheck, ArrowLeft, Loader2, Wrench, AlertTriangle, Zap, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';

function CheckoutContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isFromCart = searchParams?.get('fromCart') === '1' || searchParams?.get('cart') === '1';

  const { items } = useCartStore();
  const { directBuyItem, setDirectBuyItem, completingOrderId, setCompletingOrderId, setDirectBuyCheckoutReached } = useCheckoutStore();
  const { isAuthenticated, user } = useAuthStore();
  const { config, fetchSettings, hasLoaded } = useStoreSettingsStore();
  const [checkingSettings, setCheckingSettings] = useState(!hasLoaded);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  useEffect(() => {
    if (mounted && !isAuthenticated) {
      router.replace('/login?redirect=/checkout');
    }
  }, [mounted, isAuthenticated, router]);

  useEffect(() => {
    fetchSettings(true).finally(() => {
      setCheckingSettings(false);
    });
  }, [fetchSettings]);

  // A hand-off flag left over from an earlier order (e.g. the redirect was interrupted)
  // must not hide the empty-cart state on a fresh visit to checkout.
  useEffect(() => {
    setCompletingOrderId(null);
  }, [setCompletingOrderId]);

  // Clean up directBuyItem ONLY if user explicitly navigated from cart to cart checkout
  useEffect(() => {
    if (isFromCart && directBuyItem) {
      setDirectBuyItem(null);
    }
  }, [isFromCart, directBuyItem, setDirectBuyItem]);

  const isDirectCheckout = Boolean(directBuyItem && !isFromCart);

  // Mark this Buy Now intent as having actually reached checkout, so the abandonment
  // guard (BuyNowAbandonmentGuard) knows a later navigation away is a real abandonment
  // rather than e.g. closing the pre-checkout login prompt without authenticating.
  useEffect(() => {
    if (mounted && isAuthenticated && isDirectCheckout) {
      setDirectBuyCheckoutReached(true);
    }
  }, [mounted, isAuthenticated, isDirectCheckout, setDirectBuyCheckoutReached]);

  const userRole = (user as any)?.role || user?.roleId || '';
  const userRoleUpper = typeof userRole === 'string' ? userRole.toUpperCase() : '';
  const isAdmin = userRoleUpper.includes('ADMIN') || (user?.permissions || []).includes('*');
  const isMaintenance = Boolean(config.maintenanceMode);

  if (!mounted || !isAuthenticated) {
    return (
      <main className="w-full bg-slate-50 min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-gray-500" />
        <p className="text-xs text-gray-500 font-medium tracking-wide">Redirecting to login...</p>
      </main>
    );
  }

  if (checkingSettings && !hasLoaded) {
    return (
      <main className="w-full bg-slate-50 min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-gray-500" />
        <p className="text-xs text-gray-500 font-medium tracking-wide">Verifying store status...</p>
      </main>
    );
  }

  if (isMaintenance) {
    return (
      <main className="w-full bg-slate-50 min-h-[80vh] flex items-center justify-center px-4 py-12">
        <div className="max-w-lg w-full bg-white rounded-2xl shadow-xl border border-amber-200 p-8 sm:p-10 text-center space-y-6">
          <div className="w-16 h-16 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center mx-auto shadow-inner">
            <Wrench size={32} />
          </div>

          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-widest text-amber-700 uppercase bg-amber-100/70 px-3 py-1 rounded-full border border-amber-300">
              <AlertTriangle size={12} /> Scheduled System Maintenance
            </span>
            <h2 className="text-2xl font-bold text-gray-900 tracking-tight">Checkout is Temporarily Paused</h2>
            <p className="text-sm text-gray-600 leading-relaxed">
              {config.maintenanceNotice || 'We are currently optimizing our checkout and payment gateways to deliver an even smoother experience. Your cart items are completely safe.'}
            </p>
          </div>

          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 text-xs text-slate-600 text-left space-y-1.5">
            <p className="font-bold text-slate-800">Support & Inquiries</p>
            <p>
              Email: <span className="font-semibold text-slate-900">{config.supportEmail || 'support@yox.com'}</span>
            </p>
            <p>
              Helpline: <span className="font-semibold text-slate-900">{config.supportPhone || '+91 98765 43210'}</span>
            </p>
          </div>

          {isAdmin && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 text-xs text-amber-900 text-left space-y-1.5">
              <p className="font-bold flex items-center gap-1.5 text-amber-950">
                <ShieldCheck size={14} className="text-amber-700" /> Admin Access Notice
              </p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Store Maintenance Mode is currently active. Checkout is paused for all users to ensure order safety during maintenance.
              </p>
              <div className="pt-1">
                <Link
                  href="/admin/settings"
                  className="inline-flex items-center gap-1 font-bold text-amber-950 underline hover:text-black text-xs"
                >
                  Manage Maintenance Mode in Admin Settings &rarr;
                </Link>
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Link
              href="/"
              className="flex-1 py-3 bg-black hover:bg-gray-900 text-white text-xs font-bold uppercase tracking-wider rounded transition-colors flex items-center justify-center"
            >
              Continue Shopping
            </Link>
            <Link
              href="/cart"
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded transition-colors flex items-center justify-center"
            >
              View Saved Bag
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // Check if items are present
  const hasItems = isDirectCheckout || items.length > 0;

  // The order was just placed: the cart/direct-buy item has been cleared and we are
  // redirecting to the order-success page. Show a finalizing screen, not "empty".
  if (!hasItems && completingOrderId) {
    return (
      <main className="w-full bg-[#F8F7F4] min-h-[70vh] flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="h-8 w-8 animate-spin text-[#1A2E4C]" />
        <p className="text-sm font-semibold text-gray-900">Order placed successfully</p>
        <p className="text-xs text-gray-500 font-medium tracking-wide">Taking you to your order confirmation...</p>
      </main>
    );
  }

  if (!hasItems) {
    return (
      <main className="w-full bg-white min-h-[70vh] flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full text-center space-y-4">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto text-gray-400">
            <ShoppingBag size={28} />
          </div>
          <h2 className="text-xl font-bold text-gray-900">Your Checkout is Empty</h2>
          <p className="text-xs text-gray-500 max-w-sm mx-auto">
            {isDirectCheckout
              ? 'No direct purchase item was selected. Please choose a product to buy.'
              : 'You have no items in your shopping bag to checkout.'}
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Link
              href="/shop"
              className="px-5 py-2.5 bg-black text-white text-xs font-bold uppercase tracking-wider rounded hover:bg-gray-800 transition-colors"
            >
              Start Shopping
            </Link>
            {items.length > 0 && (
              <Link
                href="/cart"
                className="px-5 py-2.5 bg-gray-100 text-gray-800 text-xs font-semibold rounded hover:bg-gray-200 transition-colors"
              >
                View Cart ({items.length})
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="w-full bg-[#F8F7F4] min-h-screen pb-16 pt-4 lg:pt-8">
      <div className="w-[95%] max-w-[1200px] mx-auto">

        {/* Header Breadcrumb */}
        <div className="border-b border-gray-200 pb-4 mb-6 lg:mb-8">
          <h1 className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            {isDirectCheckout ? 'Direct Buy Checkout & Payment' : 'Checkout & Payment'}
          </h1>
        </div>

        {/* 2-Column Responsive Layout */}
        <div className="flex flex-col lg:flex-row gap-8 lg:gap-12 items-start">

          {/* Left Column: Multi-Step Forms */}
          <div className="w-full lg:w-[65%]">
            <AddressSection />
            <PaymentSection />
            <OrderItemsReview />
          </div>

          {/* Right Column: Order Summary & Place Order */}
          <div className="w-full lg:w-[35%]">
            <CheckoutSummaryPanel />
          </div>

        </div>

      </div>
    </main>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-[#1A2E4C]" />
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  );
}
