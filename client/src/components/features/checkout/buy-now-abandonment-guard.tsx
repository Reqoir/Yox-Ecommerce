'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { toast } from 'sonner';
import { useCheckoutStore } from '@/store/useCheckoutStore';
import { useCartStore } from '@/store/useCartStore';

/**
 * Pages where a live Buy Now intent (`directBuyItem`) is expected to sit without
 * being considered "abandoned" yet: the checkout page itself, the two post-order
 * outcome pages (a failed payment still offers a retry link, a success hand-off
 * has already cleared directBuyItem anyway), and the login/register pages the
 * unauthenticated Buy Now flow redirects through before reaching checkout.
 */
const EXEMPT_PATHS = new Set([
  '/checkout',
  '/order-success',
  '/order-failed',
  '/login',
  '/register',
]);

/**
 * Converts an abandoned Buy Now purchase into a regular cart item.
 *
 * Mounted once at the storefront root layout. Reacts to route changes: if the
 * user navigates away from checkout (Back, Continue Shopping, any other link,
 * a fresh visit after closing the tab) while a directBuyItem is still pending
 * and was never completed, the item is moved into the regular cart so it isn't
 * lost. A successfully completed order already clears directBuyItem and sets
 * completingOrderId before redirecting, so it is never mistaken for abandonment.
 *
 * `directBuyCheckoutReached` guards against the one false-positive this
 * approach would otherwise create: an unauthenticated Buy Now click redirects
 * through `/login`, which itself pushes the pathname back to `/` to show the
 * auth modal. That is not abandonment — the user hasn't reached checkout yet —
 * so the item is only ever moved to cart once checkout was actually reached.
 *
 * The store values are subscribed to reactively (not read once via getState())
 * because zustand's persist middleware rehydrates from localStorage *after*
 * the initial client render in a Next.js app (the server has no localStorage),
 * so a hard page reload/reopened tab needs the effect to re-run once that
 * rehydration lands, even though the pathname itself hasn't changed.
 *
 * Both the checkout store and the cart store persist independently, and each
 * rehydrates on its own schedule. If this guard moved directBuyItem into the
 * cart before the cart store's own (separate) rehydration had finished, that
 * later rehydration would overwrite the in-memory cart with the stale
 * persisted value, silently discarding the item just added. So the guard
 * waits for both stores to report `hasHydrated()` before doing anything.
 */
export function BuyNowAbandonmentGuard() {
  const pathname = usePathname();
  const directBuyItem = useCheckoutStore((state) => state.directBuyItem);
  const directBuyCheckoutReached = useCheckoutStore((state) => state.directBuyCheckoutReached);
  const completingOrderId = useCheckoutStore((state) => state.completingOrderId);
  // Starts false unconditionally: `.persist` must only ever be touched client-side
  // (useEffect never runs during SSR), never from a render-time initializer.
  const [bothHydrated, setBothHydrated] = useState(false);

  useEffect(() => {
    if (bothHydrated) return;
    const checkBoth = () => {
      if (useCheckoutStore.persist.hasHydrated() && useCartStore.persist.hasHydrated()) {
        setBothHydrated(true);
      }
    };
    const unsubCheckout = useCheckoutStore.persist.onFinishHydration(checkBoth);
    const unsubCart = useCartStore.persist.onFinishHydration(checkBoth);
    checkBoth();
    return () => {
      unsubCheckout();
      unsubCart();
    };
  }, [bothHydrated]);

  useEffect(() => {
    if (!bothHydrated || !pathname || EXEMPT_PATHS.has(pathname)) return;

    // Re-read fresh state rather than trusting the closed-over hook values: this
    // is what keeps a duplicate/concurrent effect invocation (e.g. React Strict
    // Mode) a no-op once the first invocation has already cleared directBuyItem.
    const fresh = useCheckoutStore.getState();
    if (!fresh.directBuyItem || !fresh.directBuyCheckoutReached || fresh.completingOrderId) return;

    fresh.setDirectBuyItem(null);
    useCartStore.getState().addItem(fresh.directBuyItem);
    toast.success(`${fresh.directBuyItem.name} was added to your cart`);
  }, [bothHydrated, pathname, directBuyItem, directBuyCheckoutReached, completingOrderId]);

  return null;
}
