'use client';

import React, { use, useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_BANNER_FALLBACK, resolveSafeImageUrl } from '@/lib/image-fallback';
import {
  Clock,
  Sparkles,
  Flame,
  Tag,
  ArrowLeft,
  Share2,
  Heart,
  SlidersHorizontal,
  ArrowDownUp,
  Search,
  ShieldCheck,
  Truck,
  RotateCcw,
  Check,
  Package,
  Layers,
  ChevronRight,
  Sparkle,
  ShoppingBag,
  Eye
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { offersApi, OfferProductItem } from '@/api/admin/offers';
import { useFavouritesStore } from '@/store/useFavouritesStore';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { InfiniteScrollStatus } from '@/components/ui/infinite-scroll-status';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { optimizeCloudinaryUrl } from '@/lib/utils';

type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'discount-desc';

export default function OfferDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const routeParams = useParams<{ id: string }>();
  const offerId = resolvedParams?.id || routeParams?.id || '';

  const { data, isLoading, error } = useQuery({
    queryKey: ['offer-with-products', offerId],
    queryFn: () => offersApi.getOfferWithProducts(offerId),
    enabled: Boolean(offerId && offerId.trim()),
    retry: false,
  });

  const offer = data?.offer;
  const rawProducts = data?.products || [];

  // Favourites store integration
  const { isFavourite, toggleFavourite } = useFavouritesStore();

  // Search & Sorting state
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [copiedLink, setCopiedLink] = useState(false);

  // Progressive infinite scroll state
  const INITIAL_OFFER_PRODUCTS = 12;
  const OFFER_PRODUCTS_BATCH = 12;
  const [visibleCount, setVisibleCount] = useState(INITIAL_OFFER_PRODUCTS);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  // Live countdown timer state
  const [timeLeft, setTimeLeft] = useState<{ days: number; hours: number; mins: number; secs: number } | null>(null);

  useEffect(() => {
    if (!offer?.endDate || !offer.isLimitedTime) {
      setTimeLeft(null);
      return;
    }

    const targetDate = new Date(offer.endDate).getTime();

    const updateTimer = () => {
      const now = new Date().getTime();
      const distance = targetDate - now;

      if (distance <= 0) {
        setTimeLeft({ days: 0, hours: 0, mins: 0, secs: 0 });
        return;
      }

      setTimeLeft({
        days: Math.floor(distance / (1000 * 60 * 60 * 24)),
        hours: Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
        mins: Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60)),
        secs: Math.floor((distance % (1000 * 60)) / 1000),
      });
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [offer]);

  // Filter and sort products
  const filteredProducts = useMemo(() => {
    let result = [...rawProducts];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(p => p.name.toLowerCase().includes(q));
    }

    switch (sortBy) {
      case 'price-asc':
        result.sort((a, b) => a.discountedPrice - b.discountedPrice);
        break;
      case 'price-desc':
        result.sort((a, b) => b.discountedPrice - a.discountedPrice);
        break;
      case 'discount-desc':
        result.sort((a, b) => b.discountPercentage - a.discountPercentage);
        break;
      case 'featured':
      default:
        break;
    }

    return result;
  }, [rawProducts, searchQuery, sortBy]);

  // Reset to initial count on search or sort change
  useEffect(() => {
    setVisibleCount(INITIAL_OFFER_PRODUCTS);
  }, [searchQuery, sortBy, rawProducts.length]);

  const hasMore = visibleCount < filteredProducts.length;

  const handleLoadMore = () => {
    if (!hasMore || isLoadingMore) return;
    setIsLoadingMore(true);
    setTimeout(() => {
      setVisibleCount((prev) => Math.min(prev + OFFER_PRODUCTS_BATCH, filteredProducts.length));
      setIsLoadingMore(false);
    }, 200);
  };

  const { sentinelRef } = useInfiniteScroll({
    hasMore,
    isLoading: isLoadingMore,
    onLoadMore: handleLoadMore,
    rootMargin: '350px',
  });

  const displayedProducts = useMemo(() => {
    return filteredProducts.slice(0, visibleCount);
  }, [filteredProducts, visibleCount]);

  const handleShare = () => {
    if (typeof window !== 'undefined') {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      toast.success('Campaign link copied to clipboard!');
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  if (isLoading) {
    return (
      <main className="w-full bg-[#FAFAFA] min-h-screen pb-24 text-gray-900 antialiased animate-in fade-in duration-300">
        {/* Hero Banner Skeleton — Exact match aspect ratio without overlays or rounded corners */}
        <section className="w-[92%] sm:w-[94%] max-w-[1720px] mx-auto mt-3 sm:mt-6 mb-8 sm:mb-14">
          <div className="relative overflow-hidden bg-gray-200 aspect-[11/4] w-full">
            <Skeleton className="w-full h-full rounded-none bg-gray-200" />
            <Skeleton className="absolute top-2.5 right-2.5 sm:top-4 sm:right-4 w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-gray-300/80" />
          </div>
        </section>

        {/* Main Catalog Showcase Skeleton */}
        <section className="w-[92%] sm:w-[94%] max-w-[1720px] mx-auto">
          {/* Controls: Search & Sort Toolbar Skeleton */}
          <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 pb-6 mb-6 border-b border-gray-200">
            <Skeleton className="w-44 sm:w-56 h-9 rounded-lg bg-gray-200" />
            <Skeleton className="w-24 sm:w-36 h-9 rounded-lg bg-gray-200" />
          </div>

          {/* Product Grid Skeleton — Exact product card layout */}
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3.5 sm:gap-6 lg:gap-7">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="flex flex-col relative">
                {/* Image Container Skeleton */}
                <Skeleton className="w-full aspect-[3/4] rounded-[2px] bg-gray-200 mb-3" />
                {/* Text Details Skeleton */}
                <div className="space-y-1.5 px-1">
                  <Skeleton className="w-4/5 h-4 rounded-xs bg-gray-200" />
                  <Skeleton className="w-2/5 h-3.5 rounded-xs bg-gray-200" />
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    );
  }

  if (error || !offer) {
    return (
      <div className="min-h-[75vh] flex flex-col items-center justify-center p-6 text-center bg-[#FCFBFA]">
        <div className="w-16 h-16 rounded-full bg-white border border-gray-200 flex items-center justify-center mb-4 text-gray-400 shadow-xs">
          <Tag size={26} />
        </div>
        <h2 className="text-2xl sm:text-3xl font-serif font-bold text-gray-900 uppercase tracking-tight">
          Promotional Campaign Concluded
        </h2>
        <p className="text-sm text-gray-500 max-w-md mt-2 mb-6 leading-relaxed">
          This limited drop or seasonal offer is no longer active. Discover our current promotions and latest menswear arrivals.
        </p>
        <div className="flex items-center gap-3">
          <Link
            href="/offers"
            className="inline-flex items-center gap-2 bg-black text-white px-6 py-2.5 rounded-full text-xs font-bold uppercase tracking-wider hover:bg-gray-800 transition-all shadow-sm cursor-pointer"
          >
            Browse All Offers
          </Link>
          <Link
            href="/shop"
            className="inline-flex items-center gap-2 bg-white text-gray-800 border border-gray-200 px-6 py-2.5 rounded-full text-xs font-bold uppercase tracking-wider hover:bg-gray-50 transition-all shadow-2xs"
          >
            Explore Catalog
          </Link>
        </div>
      </div>
    );
  }

  const discountSummary = offer.discountType === 'PERCENTAGE'
    ? `${offer.discountValue}% OFF`
    : `₹${offer.discountValue} FLAT OFF`;

  return (
    <main className="w-full bg-[#FAFAFA] min-h-screen pb-24 text-gray-900 antialiased selection:bg-black selection:text-white">
      {/* Hero Showcase Section — Banner without text overlay and with share button on top right */}
      <section className="w-[92%] sm:w-[94%] max-w-[1720px] mx-auto mt-3 sm:mt-6 mb-8 sm:mb-14">
        <div className="relative overflow-hidden bg-gray-950 aspect-[11/4] w-full">
          {/* Background Hero Image */}
          {offer.banner?.imageUrl ? (
            <picture className="w-full h-full block">
              {offer.banner.mobileImageUrl && (
                <source
                  media="(max-width: 640px)"
                  srcSet={resolveSafeImageUrl(offer.banner.mobileImageUrl, { fallback: DEFAULT_BANNER_FALLBACK, width: 1200 })}
                />
              )}
              <img
                src={resolveSafeImageUrl(offer.banner.imageUrl, { fallback: DEFAULT_BANNER_FALLBACK, width: 2000 })}
                alt={offer.banner.title || offer.title}
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = DEFAULT_BANNER_FALLBACK;
                }}
                className="w-full h-full object-cover object-center"
              />
            </picture>
          ) : (
            <div className="absolute inset-0 w-full h-full bg-gradient-to-tr from-gray-900 via-gray-800 to-black" />
          )}

          {/* Share Button on Banner Top Right */}
          <button
            onClick={handleShare}
            className="absolute top-2.5 right-2.5 sm:top-4 sm:right-4 z-20 inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-semibold text-gray-900 bg-white/80 hover:bg-white hover:text-black backdrop-blur-md px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-full border border-white/40 shadow-sm transition-all cursor-pointer"
            title="Share Event"
          >
            {copiedLink ? <Check size={13} className="text-emerald-600" /> : <Share2 size={13} />}
            <span className="hidden sm:inline">{copiedLink ? 'Copied' : 'Share'}</span>
          </button>
        </div>
      </section>

      {/* Main Catalog Showcase */}
      <section className="w-[92%] sm:w-[94%] max-w-[1720px] mx-auto">

        {/* Curated Toolbar: Search & Sort */}
        <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 pb-6 mb-6 border-b border-gray-200">
          {/* Search Input */}
          <div className="relative min-w-[150px] sm:min-w-[220px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search styles..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-black transition-colors"
            />
          </div>

          {/* Sort Dropdown on Right */}
          <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortOption)}>
              <SelectTrigger className="border-0 focus:ring-0 focus:ring-offset-0 p-0 h-auto bg-transparent hover:bg-transparent shadow-none [&>svg]:hidden">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-gray-900 hover:text-black transition-colors cursor-pointer">
                  <ArrowDownUp size={14} strokeWidth={1.5} />
                  <span>Sort By</span>
                </div>
              </SelectTrigger>
              <SelectContent align="end" className="bg-white border border-gray-200 rounded-none">
                <SelectItem value="featured" className="text-xs capitalize text-gray-800 cursor-pointer rounded-none">
                  Featured Order
                </SelectItem>
                <SelectItem value="price-asc" className="text-xs capitalize text-gray-800 cursor-pointer rounded-none">
                  Price: Low to High
                </SelectItem>
                <SelectItem value="price-desc" className="text-xs capitalize text-gray-800 cursor-pointer rounded-none">
                  Price: High to Low
                </SelectItem>
                <SelectItem value="discount-desc" className="text-xs capitalize text-gray-800 cursor-pointer rounded-none">
                  Biggest Discount
                </SelectItem>
              </SelectContent>
            </Select>
        </div>

        {/* Product Grid — Responsive from Mobile 360px up to 4K Ultra-Wide TV */}
        {filteredProducts.length === 0 ? (
          <div className="text-center py-20 border border-dashed border-gray-200 rounded-2xl bg-white">
            <div className="w-14 h-14 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-3 text-gray-400">
              <Package size={26} />
            </div>
            <h3 className="text-base font-bold text-gray-900">No Matching Styles Found</h3>
            <p className="text-xs sm:text-sm text-gray-500 max-w-sm mx-auto mt-1 mb-6">
              {searchQuery ? `No styles matching "${searchQuery}" in this promotion.` : 'Styles are being refreshed for this offer.'}
            </p>
            {searchQuery ? (
              <button
                onClick={() => setSearchQuery('')}
                className="text-xs font-bold text-black border-b border-black pb-0.5 hover:opacity-75 transition-opacity"
              >
                Clear Search Filter
              </button>
            ) : (
              <Link
                href="/shop"
                className="inline-flex items-center gap-2 bg-[#0F172A] text-white text-xs font-bold px-5 py-2.5 rounded-full hover:bg-black transition-colors"
              >
                Explore All Catalog
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3.5 sm:gap-6 lg:gap-7">
            {displayedProducts.map((product) => {
              const isFav = isFavourite(product.id);

              return (
                <div
                  key={product.id}
                  className="group flex flex-col relative"
                >
                  <Link href={`/product/${product.slug || product.id}`} className="block">
                    {/* Image Container */}
                    <div className="relative aspect-[3/4] bg-[#F2F2F2] mb-3 overflow-hidden rounded-[2px]">
                      {product.thumbnail ? (
                        <>
                          <img
                            src={resolveSafeImageUrl(product.thumbnail, { category: product.name })}
                            alt={product.name}
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = resolveSafeImageUrl(null, { category: product.name });
                            }}
                            className={`w-full h-full object-cover object-top transition-all duration-300 ${
                              product.inStock === false ? 'grayscale' : ''
                            } ${
                              (product.secondImage || (product.images && product.images.length > 1 && product.images[1] !== product.thumbnail))
                                ? 'group-hover:opacity-0'
                                : ''
                            }`}
                          />
                          {(product.secondImage || (product.images && product.images.length > 1 && product.images[1] !== product.thumbnail)) && (
                            <img
                              src={resolveSafeImageUrl(product.secondImage || product.images![1], { category: product.name })}
                              alt={`${product.name} alternate view`}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = resolveSafeImageUrl(null, { category: product.name });
                              }}
                              className={`absolute inset-0 w-full h-full object-cover object-top opacity-0 group-hover:opacity-100 transition-all duration-300 pointer-events-none ${
                                product.inStock === false ? 'grayscale' : ''
                              }`}
                            />
                          )}
                        </>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xs text-gray-400 font-medium">
                          No Preview Available
                        </div>
                      )}

                      {/* Badge / Sold Out */}
                      {product.inStock === false ? (
                        <div className="absolute top-2.5 left-2.5 z-10 bg-black text-white px-2 py-0.5 text-[9px] font-black uppercase tracking-widest rounded-xs shadow-xs">
                          SOLD OUT
                        </div>
                      ) : product.discountPercentage > 0 ? (
                        <div className="absolute top-2.5 left-2.5 z-10 bg-rose-600 text-white px-2 py-0.5 text-[9px] font-black uppercase tracking-wider rounded-xs shadow-xs">
                          {product.discountPercentage}% OFF
                        </div>
                      ) : null}

                      {/* Wishlist Button */}
                      <button
                        type="button"
                        aria-label="Toggle favourite"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleFavourite({
                            id: product.id,
                            productId: product.id,
                            name: product.name,
                            category: 'Apparel',
                            image: product.thumbnail || '/images/product-1.jpeg',
                            price: product.discountedPrice,
                            comparePrice: product.originalPrice,
                            inStock: product.inStock !== false,
                          });
                        }}
                        className="absolute top-2.5 right-2.5 p-1.5 text-gray-600 hover:text-red-500 transition-colors z-10 cursor-pointer bg-white/60 hover:bg-white rounded-full backdrop-blur-xs"
                      >
                        <Heart
                          size={15}
                          className={isFav ? 'fill-rose-600 text-rose-600' : 'text-gray-700'}
                        />
                      </button>
                    </div>

                    {/* Product Details (Standard Design & Font) */}
                    <div className="space-y-1.5 px-1">
                      <h3 className="text-[13px] font-medium text-gray-800 line-clamp-1 truncate">
                        {product.name}
                      </h3>
                      <div className="flex items-center gap-2 text-[11px] font-medium text-gray-600">
                        <span className={`font-bold ${product.inStock === false ? 'text-gray-500' : 'text-gray-900'}`}>
                          ₹{product.discountedPrice.toLocaleString('en-IN')} INR
                        </span>
                        {product.inStock === false ? (
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                            Sold Out
                          </span>
                        ) : product.originalPrice > product.discountedPrice && (
                          <span className="line-through text-gray-400">₹{product.originalPrice.toLocaleString('en-IN')}</span>
                        )}
                      </div>
                    </div>
                  </Link>
                </div>
              );
            })}
            </div>

            {/* Infinite Scroll Sentinel */}
            {hasMore && <div ref={sentinelRef} className="h-8 w-full" />}

            <InfiniteScrollStatus
              currentCount={displayedProducts.length}
              totalCount={filteredProducts.length}
              isLoadingMore={isLoadingMore}
              itemLabel="products on offer"
            />
          </div>
        )}
      </section>
    </main>
  );
}
