"use client";

import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { resolveSafeImageList, resolveSafeImageUrl } from '@/lib/image-fallback';
import { 
  Heart, 
  Tag, 
  Loader2, 
  Minus, 
  Plus, 
  ShoppingBag, 
  Flame, 
  Maximize2,
  Clock,
  Copy,
  Check,
  Share2,
  List,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { productsApi, BackendProduct } from '@/lib/api/products';
import { offersApi } from '@/api/admin/offers';
import { useCartStore } from '@/store/useCartStore';
import { useCheckoutStore } from '@/store/useCheckoutStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useFavouritesStore } from '@/store/useFavouritesStore';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { toast } from 'sonner';
import { ProductReviews } from '@/components/features/product/product-reviews';
import { ProductSuggestions } from '@/components/features/product/product-suggestions';
import { ProductImagePreviewModal } from '@/components/features/product/product-image-preview-modal';
import { ProductShareModal } from '@/components/features/product/product-share-modal';
import { FaShare } from 'react-icons/fa6';

function productDetailRows(product: BackendProduct): { label: string; value: string }[] {
  const stored = Array.isArray(product.specifications) ? product.specifications : [];
  const rows = stored
    .map((row) => ({
      label: (row.label || '').trim(),
      value: (row.value || '').trim(),
    }))
    .filter((row) => row.label && row.value);

  const fit = (product.fit || '').trim();
  if (fit && !rows.some((row) => row.label.toLowerCase() === 'fit')) {
    rows.unshift({ label: 'Fit', value: fit });
  }
  return rows;
}

interface ProductDetailClientProps {
  productId: string;
  initialProduct?: BackendProduct | null;
}

export function ProductDetailClient({ productId: propProductId, initialProduct }: ProductDetailClientProps) {
  const routeParams = useParams<{ id: string }>();
  const rawId = propProductId || routeParams?.id || '';
  const productId = decodeURIComponent(rawId);

  const router = useRouter();
  const searchParams = useSearchParams();
  const colorFromUrl = searchParams.get('color');
  
  const { data: product, isLoading, error } = useQuery({
    queryKey: ['product', productId],
    queryFn: () => productsApi.getProductById(productId),
    initialData: initialProduct ?? undefined,
    enabled: Boolean(productId),
    retry: 1
  });

  const { data: bestOfferData } = useQuery({
    queryKey: ['best-offer', productId],
    queryFn: () => offersApi.getBestOfferForProduct(productId),
    enabled: Boolean(productId),
  });

  const [copiedOfferCode, setCopiedOfferCode] = useState<string | null>(null);

  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [selectedSize, setSelectedSize] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  
  // Image preview modal & mobile expansion states
  const [previewImageIndex, setPreviewImageIndex] = useState<number | null>(null);
  const [isMobileImagesExpanded, setIsMobileImagesExpanded] = useState<boolean>(false);

  const addItem = useCartStore((state) => state.addItem);
  const cartItems = useCartStore((state) => state.items);
  const setDirectBuyItem = useCheckoutStore((state) => state.setDirectBuyItem);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const { config } = useStoreSettingsStore();
  const { isFavourite, toggleFavourite } = useFavouritesStore();
  const isFav = product ? isFavourite(product.id, selectedColor) : false;

  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  const handleOpenShare = () => {
    setIsShareModalOpen(true);
  };

  // Initialize selected variants and SEO metadata when data loads
  useEffect(() => {
    if (product) {
      if (product.variants && product.variants.length > 0) {
        if (colorFromUrl) {
          const matchedVariant = product.variants.find(
            (v) => v.color && v.color.trim().toLowerCase() === colorFromUrl.trim().toLowerCase()
          );
          if (matchedVariant) {
            setSelectedColor(matchedVariant.color);
            setSelectedSize(matchedVariant.size || null);
          } else {
            const defaultVariant = product.variants.find(v => v.isDefault) || product.variants[0];
            setSelectedColor(defaultVariant.color);
            setSelectedSize(defaultVariant.size || null);
          }
        } else {
          const defaultVariant = product.variants.find(v => v.isDefault) || product.variants[0];
          setSelectedColor(defaultVariant.color);
          setSelectedSize(defaultVariant.size || null);
        }
      }

      // Update Document Title & SEO meta dynamically
      if (typeof document !== 'undefined') {
        const title = product.seoTitle || `${product.name} | YOX Apparel`;
        document.title = title;

        const metaDesc = document.querySelector('meta[name="description"]');
        const description = product.seoDescription || product.shortDescription || product.description || `Shop ${product.name} online at YOX.`;
        if (metaDesc) {
          metaDesc.setAttribute('content', description);
        } else {
          const meta = document.createElement('meta');
          meta.name = 'description';
          meta.content = description;
          document.head.appendChild(meta);
        }
      }
    }
  }, [product, colorFromUrl]);

  if (isLoading) {
    return (
      <main className="w-full bg-white min-h-screen pb-20 relative animate-in fade-in duration-300">
        <div className="flex flex-col lg:flex-row w-full items-start">
          {/* Left Column: 65% Image Grid Skeleton */}
          <div className="w-full lg:w-[65%] flex-shrink-0">
            <div className="grid grid-cols-2 gap-1 lg:gap-2">
              <Skeleton className="w-full aspect-[3/4] rounded-none bg-gray-100" />
              <Skeleton className="w-full aspect-[3/4] rounded-none bg-gray-100" />
              <Skeleton className="w-full aspect-[3/4] rounded-none bg-gray-100" />
              <Skeleton className="w-full aspect-[3/4] rounded-none bg-gray-100" />
            </div>
          </div>

          {/* Right Column: 35% Details & Actions Skeleton */}
          <div className="w-full lg:w-[35%] lg:pl-10 lg:pr-14 pt-6 lg:pt-8 px-4 sm:px-6">
            {/* Tag Skeleton */}
            <Skeleton className="w-16 h-4 rounded-none mb-3 bg-gray-100" />

            {/* Title Skeleton */}
            <Skeleton className="w-4/5 h-8 sm:h-9 rounded-none mb-3 bg-gray-100" />

            {/* Price Skeleton */}
            <div className="flex items-baseline gap-2 mb-4">
              <Skeleton className="w-40 h-7 rounded-none bg-gray-100" />
              <Skeleton className="w-20 h-5 rounded-none bg-gray-100" />
            </div>

            {/* Shipping Info Skeleton */}
            <Skeleton className="w-3/4 h-4 rounded-none mb-5 bg-gray-100" />
            <div className="border-b border-gray-100 pb-2 mb-5" />

            {/* Color Selector Skeleton */}
            <div className="mb-5">
              <Skeleton className="w-24 h-4 mb-2.5 rounded-none bg-gray-100" />
              <div className="flex gap-2.5">
                <Skeleton className="w-14 aspect-[3/4] rounded-none bg-gray-100" />
                <Skeleton className="w-14 aspect-[3/4] rounded-none bg-gray-100" />
                <Skeleton className="w-14 aspect-[3/4] rounded-none bg-gray-100" />
              </div>
            </div>

            {/* Size Selector Skeleton */}
            <div className="mb-5">
              <Skeleton className="w-20 h-4 mb-2.5 rounded-none bg-gray-100" />
              <div className="flex gap-2">
                <Skeleton className="w-12 h-9 rounded-none bg-gray-100" />
                <Skeleton className="w-12 h-9 rounded-none bg-gray-100" />
                <Skeleton className="w-12 h-9 rounded-none bg-gray-100" />
                <Skeleton className="w-12 h-9 rounded-none bg-gray-100" />
              </div>
            </div>

            {/* Quantity Selector Skeleton */}
            <div className="mb-6">
              <Skeleton className="w-16 h-4 mb-2.5 rounded-none bg-gray-100" />
              <Skeleton className="w-[114px] h-[36px] rounded-none bg-gray-100" />
            </div>

            {/* Action Buttons Skeleton */}
            <div className="flex flex-col gap-3 mb-8">
              <div className="flex items-center gap-3">
                <Skeleton className="flex-1 h-[48px] rounded-none bg-gray-100" />
                <Skeleton className="flex-1 h-[48px] rounded-none bg-gray-100" />
                <Skeleton className="w-12 h-[48px] rounded-none bg-gray-100 shrink-0" />
              </div>
            </div>

            {/* Offer Card Skeleton */}
            <Skeleton className="w-full h-24 rounded-none mb-6 bg-gray-100" />

            {/* Product details skeleton */}
            <div className="space-y-3 pb-6">
              <Skeleton className="w-40 h-5 rounded-none bg-gray-100" />
              <Skeleton className="w-full h-4 rounded-none bg-gray-100" />
              <Skeleton className="w-5/6 h-4 rounded-none bg-gray-100" />
              <Skeleton className="w-24 h-4 rounded-none bg-gray-100 mt-4" />
              <Skeleton className="w-2/3 h-4 rounded-none bg-gray-100" />
            </div>
          </div>
        </div>

        {/* Bottom Reviews Skeleton */}
        <div className="w-full max-w-7xl mx-auto px-4 mt-12 sm:mt-16">
          <Skeleton className="w-44 h-7 mb-6 rounded-none bg-gray-100" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Skeleton className="w-full h-36 rounded-none bg-gray-100" />
            <Skeleton className="w-full h-36 rounded-none bg-gray-100" />
          </div>
        </div>
      </main>
    );
  }

  if (error || !product) {
    return (
      <div className="w-full min-h-screen flex flex-col items-center justify-center bg-white">
        <h2 className="text-2xl font-bold text-gray-900 mb-2">Product Not Found</h2>
        <p className="text-gray-500 mb-6 text-sm">We couldn't find the product you're looking for.</p>
        <Link href="/shop" className="bg-[#1A2E4C] text-white text-sm px-6 py-2.5 rounded-none font-bold hover:bg-[#132238] transition-colors">
          Back to Shop
        </Link>
      </div>
    );
  }

  const description = (product.description || '').trim();
  const sizeAndFit = (product.sizeAndFit || '').trim();
  const materialAndCare = (product.materialAndCare || '').trim();
  const detailRows = productDetailRows(product);

  // Derive unique colors safely
  const variants = product.variants && Array.isArray(product.variants) ? product.variants : [];
  const uniqueColors = Array.from(
    new Set(variants.map(v => v.color).filter((c): c is string => Boolean(c && c.trim())))
  );
  
  // Get active variant (prioritizing default or in-stock variants if multiple matches exist)
  const activeVariant = 
    variants.find(v => v.color === selectedColor && v.size === selectedSize && v.isDefault)
    || variants.find(v => v.color === selectedColor && v.size === selectedSize && (v.stock || 0) > 0)
    || variants.find(v => v.color === selectedColor && v.size === selectedSize) 
    || variants.find(v => v.color === selectedColor && (v.stock || 0) > 0)
    || variants.find(v => v.color === selectedColor) 
    || variants[0] || null;

  // Available sizes for selected color (deduplicated to avoid duplicate React keys)
  const availableSizesForColor = Array.from(
    new Set(
      variants
        .filter(v => v.color === selectedColor)
        .map(v => v.size)
        .filter((s): s is string => Boolean(s && s.trim()))
    )
  );

  const rawImages = activeVariant?.images && activeVariant.images.length > 0
    ? activeVariant.images
    : product.thumbnail
      ? [product.thumbnail]
      : [];
  const images = resolveSafeImageList(rawImages, {
    category: typeof product.categoryId === 'string' ? product.categoryId : product.name,
  });

  const currentPrice = activeVariant?.price || 0;
  const originalPrice = activeVariant?.comparePrice || null;

  // Auto-applied best offer calculation
  const bestOffer = bestOfferData?.bestOffer || null;
  let finalPrice = currentPrice;
  let baseStrikePrice: number | null = originalPrice && originalPrice > currentPrice ? originalPrice : null;
  let offerSavings = 0;
  let finalDiscountPct = baseStrikePrice && baseStrikePrice > currentPrice 
    ? Math.round(((baseStrikePrice - currentPrice) / baseStrikePrice) * 100) 
    : 0;

  if (bestOffer && currentPrice > 0) {
    if (bestOffer.discountType === 'PERCENTAGE') {
      offerSavings = Math.round((currentPrice * bestOffer.discountValue) / 100);
      if (bestOffer.maxDiscountAmount && offerSavings > bestOffer.maxDiscountAmount) {
        offerSavings = bestOffer.maxDiscountAmount;
      }
    } else {
      offerSavings = Math.min(currentPrice, bestOffer.discountValue);
    }
    finalPrice = Math.max(0, currentPrice - offerSavings);
    
    // When product has compare amount, cross that amount!
    // If not compare amount, then only cross the price amount!
    if (originalPrice && originalPrice > finalPrice) {
      baseStrikePrice = originalPrice;
    } else {
      baseStrikePrice = currentPrice;
    }

    finalDiscountPct = baseStrikePrice > finalPrice
      ? Math.round(((baseStrikePrice - finalPrice) / baseStrikePrice) * 100)
      : Math.round((offerSavings / currentPrice) * 100);
  }
  // Stock status logic
  const variantStock = activeVariant?.stock !== undefined ? activeVariant.stock : 10;
  const isOutOfStock = variantStock <= 0;
  const isLowStock = variantStock > 0 && variantStock <= 5;
  const isAllOutOfStock = variants.length > 0 && variants.every((v: any) => (v.stock === undefined ? 0 : v.stock) <= 0);

  const handleToggleWishlist = () => {
    if (!product) return;
    const currentColor = selectedColor || activeVariant?.color || product.variants?.[0]?.color || null;
    toggleFavourite({
      id: `${product.id}__${currentColor || 'default'}`,
      productId: product.id,
      color: currentColor,
      name: product.name,
      category: typeof product.categoryId === 'string' ? product.categoryId : 'Apparel',
      image: resolveSafeImageUrl(images[0] || product.thumbnail, { category: product.name }),
      price: currentPrice,
      comparePrice: originalPrice || undefined,
      inStock: !isOutOfStock,
    });

  };

  const handleQuantity = (type: 'inc' | 'dec') => {
    if (isOutOfStock) return;
    if (type === 'inc') {
      if (quantity < variantStock) {
        setQuantity(q => q + 1);
      } else {
        toast.warning(`Maximum available stock is ${variantStock}`);
      }
    } else {
      if (quantity > 1) setQuantity(q => q - 1);
    }
  };

  const handleAddToBasket = () => {
    if (isOutOfStock || !activeVariant) {
      toast.error("This product variant is currently out of stock!");
      return;
    }

    const existingItem = cartItems.find(
      (i) => i.variantId === activeVariant.id || i.id === activeVariant.id
    );
    if (existingItem && existingItem.quantity >= variantStock) {
      toast.warning(`Maximum available stock reached for this item (${variantStock})`);
      return;
    }

    addItem({
      id: activeVariant.id,
      variantId: activeVariant.id,
      productId: product.id,
      name: product.name,
      image: images[0] || product.thumbnail,
      color: activeVariant.color || 'Default',
      size: activeVariant.size || 'Standard',
      price: finalPrice,
      comparePrice: baseStrikePrice && baseStrikePrice > finalPrice ? baseStrikePrice : undefined,
      quantity: quantity,
      stock: variantStock,
    });

    toast.success(`Added ${product.name} (${activeVariant.size || 'Standard'}, ${activeVariant.color || 'Default'}) to your cart!`);
  };

  const handleBuyNow = () => {
    if (config.maintenanceMode) {
      toast.error(config.maintenanceNotice || 'Store maintenance is currently active. Checkout is temporarily paused.');
      return;
    }

    if (isOutOfStock || !activeVariant) {
      toast.error("This product variant is currently out of stock!");
      return;
    }

    // Set ONLY this specific product variant for direct checkout
    setDirectBuyItem({
      id: activeVariant.id,
      variantId: activeVariant.id,
      productId: product.id,
      name: product.name,
      image: images[0] || product.thumbnail,
      color: activeVariant.color || 'Default',
      size: activeVariant.size || 'Standard',
      price: finalPrice,
      comparePrice: baseStrikePrice && baseStrikePrice > finalPrice ? baseStrikePrice : undefined,
      quantity: quantity,
      stock: variantStock,
    });

    if (!isAuthenticated) {
      toast.info("Please log in to complete your purchase");
      router.push('/login?callbackUrl=' + encodeURIComponent('/checkout?buyNow=1'));
      return;
    }

    router.push('/checkout?buyNow=1');
  };

  const renderOffers = () => {
    if (isOutOfStock || !bestOffer || offerSavings <= 0) return null;

    return (
      <div className="border border-gray-200 bg-[#FAFAFA] rounded-none p-4 my-5 transition-all">
        {/* Header row: Minimal tag & discount badge */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Tag size={13} className="text-gray-900 shrink-0" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-gray-900">
              Special Offer Applied
            </span>
          </div>
          <span className="text-[10px] font-bold text-[#D84141] bg-[#FDF0F0] border border-[#f0caca] px-2 py-0.5 rounded-none uppercase tracking-wider">
            {finalDiscountPct}% OFF
          </span>
        </div>

        {/* Details row: Title + Saving + Deal Price */}
        <div className="flex items-baseline justify-between gap-3 pt-1 pb-2">
          <div>
            <h4 className="text-xs sm:text-[13px] font-bold text-gray-900 leading-snug">
              {bestOffer.title}
            </h4>
            <p className="text-xs text-gray-600 mt-1">
              You save <strong className="font-bold text-gray-900">₹{offerSavings.toLocaleString('en-IN')}</strong> instantly on this piece.
            </p>
            {bestOffer.isLimitedTime && (
              <p className="text-[11px] text-gray-500 font-medium flex items-center gap-1 mt-1.5">
                <Clock size={12} className="text-gray-500" />
                <span>Limited-time promotional deal</span>
              </p>
            )}
          </div>

          <div className="shrink-0 text-right pl-3 border-l border-gray-200">
            <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider block">
              Deal Price
            </span>
            <span className="text-sm sm:text-base font-bold text-gray-900">
              ₹{finalPrice.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Footer info note */}
        <div className="mt-2.5 pt-2.5 border-t border-gray-200/70 flex items-center gap-1.5 text-[11px] text-gray-500">
          <Check size={12} className="text-gray-700 shrink-0" />
          <span>Discount is automatically applied at checkout</span>
        </div>
      </div>
    );
  };

  return (
    <main className="w-full bg-white min-h-screen pb-28 sm:pb-20 relative">
      <div className="flex flex-col lg:flex-row w-full items-start">
        
        {/* Left Column: 65% Image Grid */}
        <div className="w-full lg:w-[65%] flex-shrink-0">
          <div className="grid grid-cols-2 gap-1 lg:gap-2">
            {images.map((img, idx) => {
              // On mobile (< lg): only show first 4 images unless expanded
              const isHiddenOnMobile = !isMobileImagesExpanded && idx >= 4;
              const isFourthImageOnMobile = !isMobileImagesExpanded && idx === 3 && images.length > 4;

              return (
                <div 
                  key={idx} 
                  onClick={() => setPreviewImageIndex(idx)}
                  className={`w-full aspect-[3/4] bg-[#f7f7f7] relative group cursor-pointer overflow-hidden ${
                    isHiddenOnMobile ? 'hidden lg:block' : 'block'
                  }`}
                >
                  {/* Sold Out badge on primary image */}
                  {idx === 0 && isOutOfStock && (
                    <div className="absolute top-3 left-3 z-10">
                      <span className="bg-black/90 text-white text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-none shadow-md backdrop-blur-xs">
                        SOLD OUT
                      </span>
                    </div>
                  )}

                  <img 
                    src={img} 
                    alt={`${product.name} View ${idx + 1}`}
                    className="w-full h-full object-cover object-top mix-blend-multiply transition-transform duration-300 lg:group-hover:scale-105"
                  />
                  
                  {/* Subtle click to preview overlay hint */}
                  <div className="absolute inset-0 bg-black/0 lg:group-hover:bg-black/10 transition-colors hidden lg:flex items-center justify-center opacity-0 group-hover:opacity-100">
                    <span className="bg-black/75 text-white text-[10px] sm:text-xs px-2.5 py-1 rounded-none flex items-center gap-1 backdrop-blur-xs">
                      <Maximize2 size={12} /> Preview
                    </span>
                  </div>
                  {idx === 0 && (
                    <span className="lg:hidden absolute bottom-3 left-3 bg-black/75 text-white text-[10px] font-semibold uppercase tracking-wider px-2 py-1 inline-flex items-center gap-1">
                      <Maximize2 size={11} /> Tap to zoom
                    </span>
                  )}

                  {/* On Mobile: Overlay badge on 4th image if more images exist */}
                  {isFourthImageOnMobile && (
                    <div 
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsMobileImagesExpanded(true);
                      }}
                      className="lg:hidden absolute inset-0 bg-black/50 backdrop-blur-[2px] flex flex-col items-center justify-center text-white cursor-pointer transition-colors hover:bg-black/60"
                    >
                      <span className="text-xl font-bold tracking-tight">+{images.length - 4}</span>
                      <span className="text-[11px] uppercase tracking-wider font-semibold">More Photos</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: 35% Details & Actions */}
        <div className="w-full lg:w-[35%] lg:sticky lg:top-24 lg:pl-10 lg:pr-14 pt-6 lg:pt-8 px-4 sm:px-6">
            
            {/* Tag Badge / Sold Out Badge & Top Share Button */}
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex flex-wrap items-center gap-2">
                {isOutOfStock ? (
                  <span className="inline-block text-[10px] font-black uppercase tracking-widest text-white bg-zinc-900 px-2.5 py-1 rounded-none">
                    SOLD OUT
                  </span>
                ) : product.tag ? (
                  <span className="inline-block text-[10px] font-bold uppercase tracking-wider text-black bg-gray-100 px-2 py-0.5 rounded-none">
                    {product.tag}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={handleOpenShare}
                className="text-gray-600 hover:text-black transition-colors p-1 flex items-center gap-1.5 cursor-pointer group"
                title="Share product"
                aria-label="Share product"
              >
                <FaShare size={12} className="text-gray-500 group-hover:text-black transition-colors" />
                <span className="text-[11px] font-medium tracking-tight">Share</span>
              </button>
            </div>

            <h1 className="text-2xl sm:text-3xl font-medium text-gray-900 mb-2.5 tracking-tight">
              {product.name}
            </h1>

            {/* Price section */}
            <div className="flex flex-wrap items-baseline gap-2 mb-2">
              <span className={`text-xl sm:text-2xl font-bold ${isOutOfStock ? 'text-gray-500' : 'text-gray-900'}`}>
                Rs. {finalPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })} INR
              </span>
              {!isOutOfStock && baseStrikePrice && baseStrikePrice > finalPrice && (
                <>
                  <span className="text-[13px] sm:text-sm text-[#D84141] line-through font-medium">
                    Rs. {baseStrikePrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })} INR
                  </span>
                  <span className="text-[10px] text-[#D84141] bg-[#FDF0F0] border border-[#f0caca] px-1.5 py-0.5 rounded-none font-bold uppercase">
                    {finalDiscountPct}% OFF
                  </span>
                </>
              )}
            </div>

            {/* Stock status indicator */}
            {isOutOfStock ? (
              <div className="mb-4 p-3 bg-neutral-50 border border-neutral-200 rounded-none flex items-center gap-2.5 text-xs text-neutral-700">
                <span className="w-2 h-2 rounded-none bg-neutral-400 shrink-0" />
                <span>
                  {isAllOutOfStock
                    ? 'This product is currently sold out in all sizes and colors.'
                    : `The selected size (${selectedSize || 'this variant'}) is currently sold out.`}
                </span>
              </div>
            ) : isLowStock ? (
              <div className="mb-4">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded-none animate-pulse">
                  <Flame size={14} className="text-amber-600 shrink-0" />
                  <span>Hurry, only {variantStock} left in stock!</span>
                </div>
              </div>
            ) : null}
            
            <div className="text-[11px] text-gray-600 mb-5 border-b border-gray-200 pb-4">
              <Link href="/help-centre#shipping" className="underline hover:text-black decoration-gray-400">100% Free Shipping</Link> on all orders across India. Fast automated dispatch.
            </div>

            {/* Color Selector */}
            {uniqueColors.length > 0 && (
              <div className="mb-5">
                <div className="text-[12px] font-bold text-gray-800 mb-2.5">
                  Color: <span className="font-extrabold text-gray-900">{selectedColor || 'Select'}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {uniqueColors.map((color) => {
                    const isSelected = selectedColor === color;
                    const colorVariant = variants.find(
                      (v) => v.color === color && v.images && v.images.length > 0
                    ) || variants.find((v) => v.color === color);
                    const rawColorImg = (colorVariant?.images && colorVariant.images.length > 0)
                      ? colorVariant.images[0]
                      : product.thumbnail;
                    const colorImg = resolveSafeImageUrl(rawColorImg, {
                      category: typeof product.categoryId === 'string' ? product.categoryId : product.name,
                    });

                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => {
                          setSelectedColor(color);
                          const availableSizes = product.variants.filter(v => v.color === color).map(v => v.size);
                          if (selectedSize && !availableSizes.includes(selectedSize)) {
                            setSelectedSize(availableSizes[0] || null);
                          }
                        }}
                        title={color}
                        aria-label={`Select color ${color}`}
                        aria-pressed={isSelected}
                        className="group flex w-[72px] shrink-0 cursor-pointer flex-col text-left"
                      >
                        <span className="block aspect-[3/4] overflow-hidden bg-[#f7f7f7]">
                          <img
                            src={colorImg}
                            alt=""
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = resolveSafeImageUrl(null, {
                                category: typeof product.categoryId === 'string' ? product.categoryId : product.name,
                              });
                            }}
                            className="h-full w-full object-cover object-top"
                          />
                        </span>
                        <span className={`mt-1 truncate text-[10px] leading-tight ${isSelected ? 'font-bold text-gray-900' : 'font-medium text-gray-600'}`}>
                          {color}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Size Selector */}
            {availableSizesForColor.length > 0 && (
              <div className="mb-5">
                <div className="text-[12px] font-bold text-gray-800 mb-2.5">
                  Size: <span className="font-extrabold text-gray-900">{selectedSize || 'Select'}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {availableSizesForColor.map((size) => {
                    const isSelected = selectedSize === size;
                    const sizeVariant = variants.find(v => v.color === selectedColor && v.size === size);
                    const isSizeSoldOut = sizeVariant ? (sizeVariant.stock === undefined ? 0 : sizeVariant.stock) <= 0 : false;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setSelectedSize(size)}
                        className={`min-w-[48px] h-[34px] px-3 flex items-center justify-center text-[11px] font-bold tracking-wider transition-all border rounded-none cursor-pointer ${
                          isSelected 
                            ? 'bg-black text-white border-black shadow-xs' 
                            : isSizeSoldOut
                            ? 'bg-gray-50 text-gray-400 border-gray-200 line-through hover:border-gray-400'
                            : 'bg-white text-black border-gray-300 hover:border-black'
                        }`}
                        title={isSizeSoldOut ? `${size} (Sold Out)` : size}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quantity Selector */}
            <div className="mb-6">
              <div className="text-[12px] font-bold text-gray-800 mb-2.5">Quantity</div>
              <div className="flex items-center border border-gray-300 rounded-none overflow-hidden w-[114px] h-[36px] bg-white">
                <button 
                  type="button"
                  onClick={() => handleQuantity('dec')} 
                  disabled={isOutOfStock || quantity <= 1}
                  className="flex-1 flex items-center justify-center text-black hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed h-full transition-colors cursor-pointer"
                  aria-label="Decrease quantity"
                >
                  <Minus size={13} strokeWidth={2}/>
                </button>
                <span className="flex-1 flex items-center justify-center text-xs font-bold text-gray-900 h-full select-none">
                  {isOutOfStock ? 0 : quantity}
                </span>
                <button 
                  type="button"
                  onClick={() => handleQuantity('inc')} 
                  disabled={isOutOfStock || quantity >= variantStock}
                  className="flex-1 flex items-center justify-center text-black hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed h-full transition-colors cursor-pointer"
                  aria-label="Increase quantity"
                >
                  <Plus size={13} strokeWidth={2}/>
                </button>
              </div>
            </div>

            {/* Action Buttons (Mobile: Wishlist & Share only; Desktop: Full Row) */}
            <div className="mb-8">
              {/* Mobile Actions: Wishlist and Share only (since Add To Bag and Buy Now are sticky at the bottom) */}
              <div className="flex sm:hidden items-center gap-3">
                <button
                  type="button"
                  onClick={handleToggleWishlist}
                  className="flex-1 h-[46px] flex items-center justify-center gap-2 border border-gray-300 hover:border-black hover:bg-gray-50 active:scale-[0.98] transition-all cursor-pointer rounded-none text-xs font-bold uppercase tracking-wider text-gray-800"
                >
                  <Heart size={18} className={isFav ? "fill-red-500 text-red-500" : "text-black"} />
                  <span>{isFav ? "Wishlisted" : "Wishlist"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenShare}
                  className="flex-1 h-[46px] flex items-center justify-center gap-2 border border-gray-300 hover:border-black hover:bg-gray-50 active:scale-[0.98] transition-all cursor-pointer rounded-none text-xs font-bold uppercase tracking-wider text-gray-800"
                >
                  <FaShare size={15} className="text-black" />
                  <span>Share</span>
                </button>
              </div>

              {/* Desktop Action Buttons Row (>= sm screens) */}
              <div className="hidden sm:flex items-center gap-2.5">
                <button 
                  type="button"
                  onClick={handleAddToBasket}
                  disabled={isOutOfStock}
                  className="flex-1 flex items-center justify-center h-[48px] bg-black text-white text-[12px] font-bold hover:bg-gray-800 active:scale-[0.99] transition-all tracking-widest uppercase disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs rounded-none"
                >
                  {isOutOfStock ? 'Out Of Stock' : 'Add To Bag'}
                </button>
                <button 
                  type="button"
                  onClick={handleBuyNow}
                  disabled={isOutOfStock}
                  className="flex-1 flex items-center justify-center h-[48px] bg-[#E5DCC5] text-[12px] font-bold text-gray-900 hover:bg-[#d8cbb0] active:scale-[0.99] transition-all tracking-widest uppercase disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs rounded-none"
                >
                  {isOutOfStock ? 'Sold Out' : config.maintenanceMode ? 'Paused (Maintenance)' : 'Buy It Now'}
                </button>
                <button
                  type="button"
                  onClick={handleToggleWishlist}
                  className="w-12 h-[48px] flex items-center justify-center border border-gray-300 hover:border-black hover:bg-gray-50 active:scale-[0.96] transition-all cursor-pointer shrink-0 rounded-none"
                  title={isFav ? "Remove from Wishlist" : "Add to Wishlist"}
                  aria-label={isFav ? "Remove from Wishlist" : "Add to Wishlist"}
                >
                  <Heart size={20} className={isFav ? "fill-red-500 text-red-500" : "text-black"} />
                </button>
                <button
                  type="button"
                  onClick={handleOpenShare}
                  className="w-12 h-[48px] flex items-center justify-center border border-gray-300 hover:border-black hover:bg-gray-50 active:scale-[0.96] transition-all cursor-pointer shrink-0 rounded-none"
                  title="Share product"
                  aria-label="Share product"
                >
                  <FaShare size={17} className="text-black" />
                </button>
              </div>
            </div>

            {/* Offers card */}
            {renderOffers()}

            <div className="border-t border-gray-200 pt-5 pb-8">
              <div className="mb-3 flex items-center gap-1.5">
                <h2 className="text-[12px] font-extrabold uppercase tracking-wider text-gray-900">Product Details</h2>
                <List size={13} strokeWidth={2} className="text-gray-900" aria-hidden="true" />
              </div>

              {description && (
                <p className="mb-5 text-[13px] sm:text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                  {description}
                </p>
              )}

              {sizeAndFit && (
                <div className="mb-5">
                  <h3 className="mb-1.5 text-[12px] font-extrabold uppercase tracking-wider text-gray-900">Size & Fit</h3>
                  <p className="text-[13px] sm:text-sm text-gray-700 leading-relaxed whitespace-pre-line">{sizeAndFit}</p>
                </div>
              )}

              {materialAndCare && (
                <div className="mb-5">
                  <h3 className="mb-1.5 text-[12px] font-extrabold uppercase tracking-wider text-gray-900">Material & Care</h3>
                  <p className="text-[13px] sm:text-sm text-gray-700 leading-relaxed whitespace-pre-line">{materialAndCare}</p>
                </div>
              )}

              {detailRows.length > 0 && (
                <div className="mb-5">
                  <h3 className="mb-1.5 text-[12px] font-extrabold uppercase tracking-wider text-gray-900">Specifications</h3>
                  <div className="grid grid-cols-2 border-t border-gray-200">
                    {detailRows.map((row, index) => (
                      <div key={`${row.label}-${index}`} className="border-b border-gray-200 py-2.5 pr-4">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-gray-500">{row.label}</p>
                        <p className="mt-0.5 text-[13px] sm:text-sm font-medium text-gray-900">{row.value}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-1.5 text-[12px] font-extrabold uppercase tracking-wider text-gray-900">Shipping & Returns</h3>
                <p className="text-[13px] sm:text-sm text-gray-700 leading-relaxed">
                  100% Free Shipping on all orders across India. {config.returnWindowDays}-day hassle-free doorstep returns and exchanges.
                </p>
              </div>
            </div>

          </div>
        </div>
      
      {/* Product Suggestions: Similar Styles + More from Brand */}
      <ProductSuggestions
        currentProductId={product.id}
        categoryId={product.categoryId}
        brandId={product.brandId}
      />

      {/* Customer Reviews Section */}
      <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 sm:mt-12 mb-16 sm:mb-20">
        <ProductReviews productId={product.id} />
      </div>

      {/* Image Preview Lightbox Modal */}
      <ProductImagePreviewModal
        isOpen={previewImageIndex !== null}
        images={images}
        initialIndex={previewImageIndex ?? 0}
        productName={product.name}
        onClose={() => setPreviewImageIndex(null)}
      />

      {/* Social Share Modal */}
      <ProductShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        product={{
          id: product.id,
          name: product.name,
          price: finalPrice,
          thumbnail: activeVariant?.images?.[0] || product.thumbnail || images[0],
          currencySymbol: config.currencySymbol,
        }}
        url={
          typeof window !== 'undefined'
            ? `${window.location.origin}/product/${encodeURIComponent(product.slug || product.id)}${
                selectedColor ? `?color=${encodeURIComponent(selectedColor)}` : ''
              }`
            : undefined
        }
      />

      {/* ─── Mobile Sticky Bottom Action Bar (Replaces 4-tab BottomNav on PDP) ─── */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-gray-200 px-3 py-2.5 sm:hidden shadow-[0_-4px_16px_rgba(0,0,0,0.08)] pb-[max(10px,env(safe-area-inset-bottom))] flex items-center gap-2.5">
        <button 
          type="button"
          onClick={handleAddToBasket}
          disabled={isOutOfStock}
          className="flex-1 flex items-center justify-center h-[46px] bg-black text-white text-[12px] font-bold hover:bg-neutral-800 active:scale-[0.99] transition-all tracking-wider uppercase disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer rounded-none shadow-xs"
        >
          {isOutOfStock ? 'Out Of Stock' : 'Add To Bag'}
        </button>

        <button 
          type="button"
          onClick={handleBuyNow}
          disabled={isOutOfStock}
          className="flex-1 flex items-center justify-center h-[46px] bg-[#E5DCC5] hover:bg-[#d8cbb0] text-[12px] font-bold text-gray-900 active:scale-[0.99] transition-all tracking-wider uppercase disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer rounded-none shadow-xs"
        >
          {isOutOfStock ? 'Sold Out' : config.maintenanceMode ? 'Paused' : 'Buy Now'}
        </button>
      </div>
    </main>
  );
}
