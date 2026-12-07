'use client';

import React, { useEffect, useState, useRef, useMemo } from 'react';
import Link from 'next/link';
import { TbTruckDelivery } from 'react-icons/tb';
import { MdHeadphones } from 'react-icons/md';
import { AlertTriangle } from 'lucide-react';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { announcementItems, AnnouncementItem } from '@/api/admin/settings';

const SLIDE_DISPLAY_MS = 3000;
const SLIDE_TRANSITION_MS = 620;

export const TOPBAR_COLOR_OPTIONS = [
  { label: 'Sleek Jet Black (Classic)', value: '#000000', hex: '#000000' },
  { label: 'Navy Blue Brand (#1A2E4C)', value: '#1A2E4C', hex: '#1A2E4C' },
  { label: 'Deep Midnight Slate', value: '#0F172A', hex: '#0F172A' },
  { label: 'Emerald Pine (Festive)', value: '#064E3B', hex: '#064E3B' },
  { label: 'Royal Purple (Luxury)', value: '#581C87', hex: '#581C87' },
  { label: 'Crimson Red (Sale Event)', value: '#881337', hex: '#881337' },
  { label: 'Deep Burgundy / Wine', value: '#4A0E17', hex: '#4A0E17' },
  { label: 'Charcoal Minimal', value: '#18181B', hex: '#18181B' },
];

export function resolveTopBarColor(color?: string): string {
  if (!color) return '#000000';
  const trimmed = color.trim();
  
  const legacyMap: Record<string, string> = {
    'bg-black': '#000000',
    'black': '#000000',
    'bg-[#1A2E4C]': '#1A2E4C',
    '#1A2E4C': '#1A2E4C',
    'navy': '#1A2E4C',
    'bg-emerald-900': '#064E3B',
    'bg-purple-900': '#581C87',
    'bg-rose-900': '#881337',
    'bg-slate-900': '#0F172A',
    'bg-zinc-900': '#18181B',
  };

  if (legacyMap[trimmed]) return legacyMap[trimmed];

  if (trimmed.startsWith('bg-[')) {
    const match = trimmed.match(/bg-\[(.*?)\]/);
    if (match && match[1]) return match[1];
  }

  return trimmed;
}

export function TopBar() {
  const { config, hasLoaded, fetchSettings } = useStoreSettingsStore();

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const resolvedBg = resolveTopBarColor(config.announcementBgColor);
  const slides = useMemo(
    () => (config.announcementEnabled ? announcementItems(config) : []),
    [config]
  );
  const slidesKey = useMemo(
    () => slides.map((s) => `${s.text}::${s.link}`).join('|'),
    [slides]
  );

  const [slideIndex, setSlideIndex] = useState(0);
  const [prevIndex, setPrevIndex] = useState(-1);
  const [isPaused, setIsPaused] = useState(false);
  const clearPrevTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setSlideIndex(0);
    setPrevIndex(-1);
    if (clearPrevTimerRef.current !== null) {
      window.clearTimeout(clearPrevTimerRef.current);
      clearPrevTimerRef.current = null;
    }
  }, [slidesKey]);

  useEffect(() => {
    if (slides.length < 2 || isPaused) return;
    const interval = window.setInterval(() => {
      setSlideIndex((current) => {
        const next = (current + 1) % slides.length;
        setPrevIndex(current);
        if (clearPrevTimerRef.current !== null) {
          window.clearTimeout(clearPrevTimerRef.current);
        }
        clearPrevTimerRef.current = window.setTimeout(() => {
          setPrevIndex(-1);
          clearPrevTimerRef.current = null;
        }, SLIDE_TRANSITION_MS + 40);
        return next;
      });
    }, SLIDE_DISPLAY_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [slides.length, isPaused]);

  useEffect(() => {
    return () => {
      if (clearPrevTimerRef.current !== null) {
        window.clearTimeout(clearPrevTimerRef.current);
      }
    };
  }, []);

  const currencySymbol = config.currencySymbol || '₹';
  const threshold = Number(config.freeShippingThreshold) || 0;
  const standardFee = Number(config.standardShippingFee) || 0;
  const shippingMode =
    config.shippingMode === 'FREE_ALL' || config.shippingMode === 'FREE_ABOVE_THRESHOLD' || config.shippingMode === 'FLAT_FEE'
      ? config.shippingMode
      : threshold > 0 && standardFee > 0
        ? 'FREE_ABOVE_THRESHOLD'
        : 'FREE_ALL';
  const shippingLabel = !hasLoaded
    ? 'Fast Nationwide Delivery'
    : shippingMode === 'FLAT_FEE' && standardFee > 0
      ? `Flat ${currencySymbol}${standardFee.toLocaleString('en-IN')} Delivery`
      : shippingMode === 'FREE_ABOVE_THRESHOLD' && threshold > 0 && standardFee > 0
        ? `Free Shipping on Orders Above ${currencySymbol}${threshold.toLocaleString('en-IN')}`
        : 'Free Shipping Nationwide';
  const shippingTitle =
    hasLoaded && shippingMode === 'FREE_ABOVE_THRESHOLD' && threshold > 0 && standardFee > 0
      ? `Free delivery on orders ${currencySymbol}${threshold.toLocaleString('en-IN')} or more. Standard delivery fee: ${currencySymbol}${standardFee.toLocaleString('en-IN')}.`
      : hasLoaded && shippingMode === 'FLAT_FEE' && standardFee > 0
        ? `Standard flat delivery fee: ${currencySymbol}${standardFee.toLocaleString('en-IN')} per order.`
        : undefined;

  return (
    <>
      {/* Maintenance Mode Emergency Alert Banner */}
      {config.maintenanceMode && (
        <div className="w-full bg-amber-500 text-amber-950 px-4 py-2 text-center text-xs font-bold flex items-center justify-center gap-2 border-b border-amber-600 shadow-xs z-50">
          <AlertTriangle size={14} className="shrink-0 animate-pulse" />
          <span>{config.maintenanceNotice || 'Notice: Store maintenance is currently underway. Online order fulfillment may experience brief delays.'}</span>
        </div>
      )}

      {/* Main Announcement & Store Features Bar */}
      <div
        className="w-full text-white min-h-[34px] sm:h-9 py-1.5 sm:py-0 flex items-center justify-center transition-colors duration-300 border-b border-white/10"
        style={{ backgroundColor: resolvedBg }}
      >
        <div className="w-full max-w-[1500px] px-3 sm:px-5 mx-auto flex items-center justify-between gap-3 text-[11px] sm:text-xs">

          {/* Left (Desktop/Tablet): Authoritative Shipping Threshold */}
          <div
            className="hidden sm:flex items-center gap-1.5 text-white/90 shrink-0 font-medium tracking-[0.01em]"
            title={shippingTitle}
          >
            <TbTruckDelivery className="text-[15px] text-emerald-400 shrink-0" />
            <span>{shippingLabel}</span>
          </div>

          {/* Center (All Viewports — Main Focus): Cyclic Horizontal Announcement Slider */}
          <div
            className="relative min-h-[22px] sm:h-6 flex-1 min-w-0 overflow-hidden px-1 sm:px-4"
            onMouseEnter={() => setIsPaused(true)}
            onMouseLeave={() => setIsPaused(false)}
            onFocusCapture={() => setIsPaused(true)}
            onBlurCapture={() => setIsPaused(false)}
            aria-live="polite"
          >
            {slides.length > 0 ? (
              slides.map((slide, index) => {
                const isActive = index === slideIndex;
                const isLeaving = index === prevIndex && !isActive;
                const translateClass = isActive
                  ? 'translate-x-0 opacity-100 z-10'
                  : isLeaving
                    ? '-translate-x-full opacity-100 z-0'
                    : 'translate-x-full opacity-0 pointer-events-none';
                const transitionClass =
                  isActive || isLeaving
                    ? 'transition-transform duration-[600ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
                    : 'transition-none';

                return (
                  <div
                    key={`${slide.text}-${index}`}
                    className={`absolute inset-0 flex items-center justify-center ${transitionClass} ${translateClass}`}
                    aria-hidden={!isActive}
                  >
                    <AnnouncementSlide slide={slide} active={isActive} />
                  </div>
                );
              })
            ) : (
              <span className="flex h-full items-center justify-center text-center font-medium text-white/85 text-[11px] leading-snug tracking-[0.015em] sm:text-xs truncate">
                {config.storeName} — {config.tagline}
              </span>
            )}
          </div>

          {/* Right (Desktop): Clickable Support Contact (Static country label removed) */}
          <div className="hidden md:flex items-center shrink-0 text-white/85 font-medium tracking-[0.01em]">
            {config.supportPhone && (
              <a
                href={`tel:${config.supportPhone.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1.5 hover:text-white transition-colors"
                title="Customer Care"
              >
                <MdHeadphones className="text-sm text-amber-300 shrink-0" />
                <span>Need help? {config.supportPhone}</span>
              </a>
            )}
          </div>

        </div>
      </div>
    </>
  );
}

function AnnouncementSlide({ slide, active }: { slide: AnnouncementItem; active: boolean }) {
  const className =
    'inline-flex max-w-full items-center justify-center text-center text-[11px] font-semibold tracking-[0.02em] leading-snug text-amber-300 sm:text-xs line-clamp-1 sm:truncate';
  if (!slide.link) {
    return <span className={className}>{slide.text}</span>;
  }
  if (/^https?:\/\//i.test(slide.link)) {
    return (
      <a href={slide.link} className={`${className} hover:underline`} target="_blank" rel="noreferrer" tabIndex={active ? 0 : -1}>
        {slide.text}
      </a>
    );
  }
  if (!slide.link.startsWith('/') || slide.link.startsWith('//')) {
    return <span className={className}>{slide.text}</span>;
  }
  return (
    <Link href={slide.link} className={`${className} hover:underline`} tabIndex={active ? 0 : -1}>
      {slide.text}
    </Link>
  );
}
