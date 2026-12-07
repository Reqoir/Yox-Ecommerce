'use client';

import React, { useMemo } from 'react';
import { useProducts } from '@/hooks/admin/useProducts';
import { useQuery } from '@tanstack/react-query';
import { offersApi } from '@/api/admin/offers';
import { calculateBestOffer } from '@/lib/offers';
import { resolveSafeImageUrl } from '@/lib/image-fallback';
import { HomeProductRail } from '@/components/features/home/home-product-rail';

function isBestSeller(product: any) {
  const tag = String(product.tag || '').toUpperCase();
  return tag === 'BESTSELLER' || tag === 'POPULAR' || Number(product.salesCount) > 0;
}

export function BestSellersSection() {
  const { products: dbProducts, isLoading } = useProducts();
  const { data: activeOffers = [] } = useQuery({
    queryKey: ['active-offers'],
    queryFn: offersApi.getActive,
  });

  const bestSellers = useMemo(() => {
    if (!dbProducts || dbProducts.length === 0) return [];

    const ranked = dbProducts
      .filter((p: any) => p.isActive !== false && isBestSeller(p))
      .sort((a: any, b: any) => Number(b.salesCount || 0) - Number(a.salesCount || 0))
      .slice(0, 24);

    return ranked.map((p: any) => {
      const variants = p.variants || [];
      const firstVariant = variants.find((v: any) => v.isDefault) || variants[0];
      const validPrices = variants
        .map((v: any) => v.price)
        .filter((pr: any) => typeof pr === 'number' && pr > 0);
      const minPrice = validPrices.length > 0 ? Math.min(...validPrices) : firstVariant?.price || 999;
      const comparePrice = firstVariant?.comparePrice || null;
      const offerResult = calculateBestOffer(p, minPrice, activeOffers, comparePrice);
      const finalPrice = offerResult.hasOffer ? offerResult.discountedPrice : minPrice;
      const strikePrice = offerResult.hasOffer
        ? offerResult.originalPrice
        : (comparePrice && comparePrice > minPrice ? comparePrice : null);

      let badge = 'Best Seller';
      let badgeColor = 'text-gray-900';
      if (offerResult.hasOffer) {
        badge = offerResult.badgeText || `${offerResult.discountPercentage}% off`;
        badgeColor = 'text-rose-600 font-bold';
      }

      const variantImages = (firstVariant?.images || []).filter(Boolean);
      const allVariantImages = variants.flatMap((v: any) => v.images || []).filter(Boolean);
      const allImages = Array.from(new Set([
        ...variantImages,
        ...(p.thumbnail ? [p.thumbnail] : []),
        ...allVariantImages,
      ]));
      const allColors = Array.from(new Set(variants.map((v: any) => v.color).filter(Boolean))) as string[];
      if (firstVariant?.color && allColors.includes(firstVariant.color)) {
        allColors.sort((a, b) => (a === firstVariant.color ? -1 : b === firstVariant.color ? 1 : 0));
      }

      return {
        id: String(p.id),
        name: p.name,
        price: finalPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 }),
        comparePrice: strikePrice ? strikePrice.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : null,
        badge,
        badgeColor,
        image: resolveSafeImageUrl(allImages[0], { category: p.name }),
        secondImage: allImages[1] ? resolveSafeImageUrl(allImages[1], { category: p.name }) : null,
        href: `/product/${p.slug || p.id}`,
        colors: allColors,
        isOutOfStock: variants.length === 0 || variants.every((v: any) => (v.stock === undefined ? 0 : v.stock) <= 0),
      };
    });
  }, [dbProducts, activeOffers]);

  return (
    <HomeProductRail
      title="Best Sellers"
      viewAllHref={`/shop?sort=${encodeURIComponent('Best Selling')}`}
      products={bestSellers}
      isLoading={isLoading}
    />
  );
}
