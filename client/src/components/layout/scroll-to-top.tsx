'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * The storefront shares one layout, so a link clicked in the footer
 * otherwise keeps the previous scroll position and the next page opens
 * at the bottom. Reset to the top on every route change.
 */
export function ScrollToTop() {
  const pathname = usePathname();

  useEffect(() => {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
  }, []);

  useEffect(() => {
    const scroll = () => {
      const id = window.location.hash.replace('#', '');
      const target = id ? document.getElementById(id) : null;
      if (target) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
      window.scrollTo(0, 0);
    };
    scroll();
    const frame = requestAnimationFrame(scroll);
    const timer = window.setTimeout(scroll, 60);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [pathname]);

  return null;
}
