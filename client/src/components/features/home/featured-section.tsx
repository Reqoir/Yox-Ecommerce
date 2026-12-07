"use client";

import React, { useMemo } from 'react';
import { useProducts } from '@/hooks/admin/useProducts';
import { useQuery } from '@tanstack/react-query';
import { offersApi } from '@/api/admin/offers';
import { calculateBestOffer } from '@/lib/offers';
import { resolveSafeImageUrl } from '@/lib/image-fallback';
import { HomeProductRail } from '@/components/features/home/home-product-rail';

export function FeaturedSection() {
  const { products: dbProducts, isLoading } = useProducts();
  const { data: activeOffers = [] } = useQuery({
    queryKey: ['active-offers'],
    queryFn: offersApi.getActive,
  });

  const featuredList = useMemo(() => {
    if (dbProducts && dbProducts.length > 0) {
      // Filter active products
      const active = dbProducts.filter((p: any) => p.isActive !== false);

      // Prioritize products marked isFeatured === true or with tag FEATURED / BESTSELLER
      const featuredOnly = active.filter(
        (p: any) => p.isFeatured || p.tag?.toUpperCase() === 'FEATURED' || p.tag?.toUpperCase() === 'BESTSELLER'
      );

      // If we have featured items, use them; if fewer than 4, append other active products
      const combined = [...featuredOnly];
      active.forEach((p: any) => {
        if (!combined.some((item: any) => item.id === p.id)) {
          combined.push(p);
        }
      });

      return combined.slice(0, 24).map((p: any) => {
        const variants = p.variants || [];
        const firstVariant = variants.find((v: any) => v.isDefault) || variants[0];
        const validPrices = variants
          .map((v: any) => v.price)
          .filter((pr: any) => typeof pr === 'number' && pr > 0);
        const minPrice = validPrices.length > 0 ? Math.min(...validPrices) : firstVariant?.price || 999;
        const comparePrice = firstVariant?.comparePrice || null;

        // Auto-applied offer calculation
        const offerResult = calculateBestOffer(p, minPrice, activeOffers, comparePrice);
        const finalPrice = offerResult.hasOffer ? offerResult.discountedPrice : minPrice;
        const strikePrice = offerResult.hasOffer 
          ? offerResult.originalPrice 
          : (comparePrice && comparePrice > minPrice ? comparePrice : null);

        let badge = p.tag || null;
        let badgeColor = 'text-gray-800';

        if (offerResult.hasOffer) {
          badge = offerResult.badgeText || `${offerResult.discountPercentage}% off`;
          badgeColor = 'text-rose-600 font-bold';
        } else if (comparePrice && comparePrice > minPrice) {
          const discount = Math.round(((comparePrice - minPrice) / comparePrice) * 100);
          badge = `${discount}% off`;
          badgeColor = 'text-green-600';
        } else if (p.isFeatured) {
          badge = 'Featured';
          badgeColor = 'text-amber-700';
        }

        const variantImages = (firstVariant?.images || []).filter(Boolean);
        const allVariantImages = variants.flatMap((v: any) => v.images || []).filter(Boolean);
        const allImages = Array.from(
          new Set([
            ...variantImages,
            ...(p.thumbnail ? [p.thumbnail] : []),
            ...allVariantImages,
          ])
        );
        const image = resolveSafeImageUrl(allImages[0], { category: p.name });
        const secondImage = allImages[1] ? resolveSafeImageUrl(allImages[1], { category: p.name }) : null;

        const allColors = Array.from(new Set(variants.map((v: any) => v.color).filter(Boolean))) as string[];
        if (firstVariant?.color && allColors.includes(firstVariant.color)) {
          allColors.sort((a, b) => a === firstVariant.color ? -1 : b === firstVariant.color ? 1 : 0);
        }

        const isOutOfStock = variants.length === 0 || variants.every((v: any) => (v.stock === undefined ? 0 : v.stock) <= 0);

        return {
          id: String(p.id),
          name: p.name,
          price: finalPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 }),
          comparePrice: strikePrice
            ? strikePrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })
            : null,
          badge,
          badgeColor,
          image,
          secondImage,
          href: `/product/${p.slug || p.id}`,
          colors: allColors,
          isOutOfStock,
        };
      });
    }

    return [];
  }, [dbProducts, activeOffers]);

  return (
    <HomeProductRail
      title="Featured"
      viewAllHref="/shop?featured=1"
      products={featuredList}
      isLoading={isLoading}
    />
  );
}
