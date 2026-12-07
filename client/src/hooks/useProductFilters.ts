"use client";

import { useMemo, useCallback } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { useProducts } from '@/hooks/admin/useProducts';
import { useCategories } from '@/hooks/admin/useCategories';
import { useBrands } from '@/hooks/admin/useBrands';
import { useQuery } from '@tanstack/react-query';
import { offersApi } from '@/api/admin/offers';
import { productApi } from '@/api/admin/products';
import { calculateBestOffer } from '@/lib/offers';
import { matchesProductSearch } from '@/lib/search';
import { Product, ProductFit, ProductSize, ProductTag, SortOption } from '@/types/product';
import { resolveSafeImageUrl, resolveSafeImageList, getCategoryFallbackImage } from '@/lib/image-fallback';

/** Upper bound used by the price UI. A missing `maxprice` param means "no upper limit". */
export const PRICE_FILTER_CEILING = 10000;

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();

/** Discount percentage shown on a product card (compare-at price or active offer). */
export function getProductDiscountPct(p: Product): number {
  if (p.originalPrice && p.originalPrice > p.price) {
    return Math.round(((p.originalPrice - p.price) / p.originalPrice) * 100);
  }
  return p.offerDiscountPct || 0;
}

export function useProductFilters() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const {
    products: dbProducts,
    isLoading: isProductsLoading,
    isError: isProductsError,
    refetch: refetchProducts,
  } = useProducts();
  const { categories: apiCategories } = useCategories();
  const { brands: apiBrands } = useBrands();

  const { data: activeOffers = [] } = useQuery({
    queryKey: ['active-offers'],
    queryFn: offersApi.getActive,
  });

  const { data: filterFacets, isLoading: isFacetsLoading } = useQuery({
    queryKey: ['product-filter-facets'],
    queryFn: () => productApi.getFilters(),
    staleTime: 60 * 1000,
  });

  // Map category ID to Category Name for display
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    // Default known mappings as safe fallbacks to prevent flash of raw IDs
    map.set('6a93cf5adede7faa4aa3a0d4', 'Shirts');
    map.set('6a93d021dede7faa4aa3a104', 'T-Shirt');
    map.set('6a93cf81dede7faa4aa3a0dd', 'Pants');
    map.set('6a93cff6dede7faa4aa3a0fb', 'Jacket');
    map.set('6a93cfdbdede7faa4aa3a0f2', 'Accessories');
    map.set('6a93cfa6dede7faa4aa3a0e6', 'Casual Shirts');
    map.set('6a97e323e1d2403e84e2b157', 'Oxford');
    map.set('6a97e3852687f0021b4eeb0b', 'Linen');

    apiCategories.forEach(c => {
      if (c.id) {
        map.set(c.id, c.name);
        map.set(c.id.toLowerCase(), c.name);
      }
      if (c.slug) {
        map.set(c.slug.toLowerCase(), c.name);
      }
    });
    return map;
  }, [apiCategories]);

  // Map brand ID to Brand Name for display and search
  const brandMap = useMemo(() => {
    const map = new Map<string, string>();
    apiBrands.forEach(b => map.set(b.id, b.name));
    return map;
  }, [apiBrands]);

  // Combine database products with fallback mock products (split by color variant)
  const allProducts = useMemo<Product[]>(() => {
    if (dbProducts && dbProducts.length > 0) {
      const expanded: Product[] = [];

      dbProducts.forEach((p: any, idx: number) => {
        const variants = p.variants || [];
        const catName = p.categoryId ? categoryMap.get(p.categoryId) || p.categoryId : 'Apparel';
        const subCatName = p.subCategoryId ? categoryMap.get(p.subCategoryId) || p.subCategoryId : undefined;
        const brandName = p.brandId ? brandMap.get(p.brandId) || (p as any).brand || (p as any).brandName : (p as any).brand || undefined;
        const allProductColors: string[] = Array.from(new Set(variants.map((v: any) => v.color).filter(Boolean))) as string[];

        // Group variants by color
        const colorMap = new Map<string, typeof variants>();

        variants.forEach((v: any) => {
          const colorKey = (v.color || 'Default').trim();
          if (!colorMap.has(colorKey)) {
            colorMap.set(colorKey, []);
          }
          colorMap.get(colorKey)!.push(v);
        });

        // If no variants exist or no colors defined
        if (colorMap.size === 0) {
          const allVariantImages = variants.flatMap((v: any) => v.images || []).filter(Boolean);
          const allImgs = Array.from(new Set([
            ...(p.thumbnail ? [p.thumbnail] : []),
            ...allVariantImages,
          ]));
          const secondImg = allImgs.length > 1 ? allImgs[1] : null;
          const safePrimaryImg = resolveSafeImageUrl(allImgs[0] || p.thumbnail, { category: catName });
          const safeSecondImg = secondImg ? resolveSafeImageUrl(secondImg, { category: catName }) : null;
          const safeImages = resolveSafeImageList(allImgs, { category: catName });

          expanded.push({
            id: (p.id as any) || idx + 100,
            productId: p.id,
            colorCardId: `${p.id}-default`,
            name: p.name,
            brand: brandName,
            categoryId: p.categoryId,
            subCategoryId: p.subCategoryId,
            category: catName as any,
            subCategory: subCatName,
            image: safePrimaryImg,
            secondImage: safeSecondImg && safeSecondImg !== safePrimaryImg ? safeSecondImg : null,
            images: safeImages,
            price: 999,
            bestPrice: 899,
            tag: (p.tag as ProductTag) || undefined,
            sizes: [],
            colors: allProductColors,
            fit: (p.fit as ProductFit) || undefined,
            description: p.description || p.shortDescription || undefined,
            inStock: p.isActive !== false && (variants.length === 0 || variants.some((v: any) => (v.stock || 0) > 0)),
            href: `/product/${p.id}`,
            createdAt: p.createdAt,
            salesCount: p.salesCount || 0,
            isFeatured: Boolean(p.isFeatured) || String(p.tag || '').toUpperCase() === 'FEATURED',
          });
          return;
        }

        // For each color group, create an individual product card
        colorMap.forEach((colorVariants, colorName) => {
          const sizes = Array.from(new Set(colorVariants.map((v: any) => v.size).filter(Boolean))) as ProductSize[];

          let minPrice = 999;
          let originalPrice: number | undefined = undefined;

          const validPrices = colorVariants.map((v: any) => v.price).filter((price: any) => typeof price === 'number' && price > 0);
          if (validPrices.length > 0) {
            minPrice = Math.min(...validPrices);
          }

          const validComparePrices = colorVariants
            .map((v: any) => v.comparePrice)
            .filter((cp: any): cp is number => typeof cp === 'number' && cp > 0);
          if (validComparePrices.length > 0) {
            originalPrice = Math.max(...validComparePrices);
          }

          // First image of this color variant group, falling back to p.thumbnail
          const variantImages = colorVariants.flatMap((v: any) => v.images || []).filter(Boolean);
          const allVariantImages = variants.flatMap((v: any) => v.images || []).filter(Boolean);
          const firstImage = variantImages[0] || p.thumbnail || allVariantImages[0] || getCategoryFallbackImage(catName);

          // Second image: use second image of this color variant; fallback to other variants or thumbnail
          const secondImage = 
            variantImages.find((img: string) => img !== firstImage) ||
            allVariantImages.find((img: string) => img !== firstImage) ||
            (p.thumbnail && p.thumbnail !== firstImage ? p.thumbnail : null) ||
            null;

          const combinedImages = Array.from(
            new Set([firstImage, ...(secondImage ? [secondImage] : []), ...variantImages])
          );

          const isDefaultColor = colorName.toLowerCase() === 'default';
          const href = isDefaultColor
            ? `/product/${p.id}`
            : `/product/${p.id}?color=${encodeURIComponent(colorName)}`;

          // Evaluate active best offer for this product
          const offerResult = calculateBestOffer(p, minPrice, activeOffers, originalPrice);
          const finalCardPrice = offerResult.hasOffer ? offerResult.discountedPrice : minPrice;
          const finalStrikePrice = offerResult.hasOffer
            ? offerResult.originalPrice
            : (originalPrice && originalPrice > minPrice ? originalPrice : undefined);

          expanded.push({
            id: isDefaultColor ? p.id : `${p.id}-${colorName}`,
            productId: p.id,
            colorCardId: `${p.id}-${colorName}`,
            currentColor: isDefaultColor ? undefined : colorName,
            name: p.name,
            brand: brandName,
            categoryId: p.categoryId,
            subCategoryId: p.subCategoryId,
            category: catName as any,
            subCategory: subCatName,
            image: resolveSafeImageUrl(firstImage, { category: catName }),
            secondImage: secondImage ? resolveSafeImageUrl(secondImage, { category: catName }) : null,
            images: resolveSafeImageList(combinedImages, { category: catName }),
            price: finalCardPrice,
            originalPrice: finalStrikePrice,
            bestPrice: Math.round(finalCardPrice * 0.9),
            tag: (p.tag as ProductTag) || undefined,
            offerTitle: offerResult.bestOffer?.title,
            offerBadge: offerResult.badgeText || undefined,
            offerSavings: offerResult.savings || undefined,
            offerDiscountPct: offerResult.discountPercentage || undefined,
            sizes: sizes,
            colors: (allProductColors.length > 0 ? allProductColors : [colorName]) as string[],
            fit: (p.fit as ProductFit) || undefined,
            description: p.description || p.shortDescription || undefined,
            inStock: p.isActive !== false && colorVariants.length > 0 && colorVariants.some((v: any) => (v.stock || 0) > 0),
            href: href,
            createdAt: p.createdAt,
            salesCount: p.salesCount || 0,
            isFeatured: Boolean(p.isFeatured) || String(p.tag || '').toUpperCase() === 'FEATURED',
          });
        });
      });

      return expanded;
    }
    return [];
  }, [dbProducts, categoryMap, brandMap, activeOffers]);

  // Read current filter state from URL search params
  const searchQuery = searchParams.get('search') || '';
  const category = searchParams.get('category') || null;
  const subCategory = searchParams.get('subcategory') || null;
  const brand = searchParams.get('brand') || null;
  const rawMinPrice = searchParams.get('minprice') || searchParams.get('minPrice');
  const minPrice = rawMinPrice && !isNaN(Number(rawMinPrice)) ? Number(rawMinPrice) : 0;
  
  const rawMaxPrice = searchParams.get('maxprice') || searchParams.get('maxPrice');
  const hasMaxPrice = !!rawMaxPrice && !isNaN(Number(rawMaxPrice)) && Number(rawMaxPrice) < PRICE_FILTER_CEILING;
  const maxPrice = hasMaxPrice ? Number(rawMaxPrice) : PRICE_FILTER_CEILING;
  const rawMinDiscount = searchParams.get('mindiscount') || searchParams.get('minDiscount');
  const minDiscount = rawMinDiscount && !isNaN(Number(rawMinDiscount)) ? Math.max(0, Number(rawMinDiscount)) : 0;
  const rawSort = searchParams.get('sort') || 'Relevance';
  const sortAliases: Record<string, SortOption> = {
    newest: 'Newest Arrivals',
    popular: 'Best Selling',
    bestsellers: 'Best Selling',
    'best-selling': 'Best Selling',
  };
  const sortBy = (sortAliases[rawSort.toLowerCase()] || rawSort) as SortOption;
  const featuredOnly = searchParams.get('featured') === '1' || searchParams.get('featured') === 'true';
  const inStockOnly = (searchParams.get('instock') || searchParams.get('inStock')) === 'true';
  const onSaleOnly = (searchParams.get('onsale') || searchParams.get('onSale')) === 'true';

  const selectedSizes = useMemo(() => {
    const raw = searchParams.get('sizes');
    return raw ? (raw.split(',') as ProductSize[]) : [];
  }, [searchParams]);

  const selectedFits = useMemo(() => {
    const raw = searchParams.get('fits');
    return raw ? (raw.split(',') as ProductFit[]) : [];
  }, [searchParams]);

  const selectedTags = useMemo(() => {
    const raw = searchParams.get('tags');
    return raw ? (raw.split(',') as ProductTag[]) : [];
  }, [searchParams]);

  const selectedColors = useMemo(() => {
    const raw = searchParams.get('colors');
    return raw ? raw.split(',') : [];
  }, [searchParams]);

  // Dynamically extract available Sizes, Fits, Colors, and Tags directly from current database products catalog
  const availableSizes = useMemo(() => {
    const sizes = new Set<ProductSize>();
    allProducts.forEach((p) => {
      p.sizes?.forEach((s) => { if (s) sizes.add(s); });
    });
    return Array.from(sizes);
  }, [allProducts]);

  const availableFits = useMemo(() => {
    const fits = new Set<ProductFit>();
    allProducts.forEach((p) => {
      if (p.fit) fits.add(p.fit);
    });
    return Array.from(fits);
  }, [allProducts]);

  const availableColors = useMemo(() => {
    const colors = new Map<string, string>();
    allProducts.forEach((p) => {
      p.colors?.forEach((c) => {
        const key = norm(c);
        if (key && !colors.has(key)) colors.set(key, c.trim());
      });
    });
    return Array.from(colors.values());
  }, [allProducts]);

  const availableTags = useMemo(() => {
    const tags = new Set<ProductTag>();
    allProducts.forEach((p) => {
      if (p.tag) tags.add(p.tag);
    });
    return Array.from(tags);
  }, [allProducts]);

  // Helper to update search parameters in URL
  const updateQueryParams = useCallback(
    (newParams: Record<string, string | number | null | undefined>) => {
      const params = new URLSearchParams(searchParams.toString());

      Object.entries(newParams).forEach(([key, value]) => {
        const lowerKey = key.toLowerCase();
        // Delete all matching existing keys case-insensitively
        for (const existingKey of Array.from(params.keys())) {
          if (existingKey.toLowerCase() === lowerKey) {
            params.delete(existingKey);
          }
        }

        if (
          value !== null &&
          value !== undefined &&
          value !== '' &&
          !(value === 0 && lowerKey === 'minprice') &&
          !(value === 10000 && lowerKey === 'maxprice')
        ) {
          params.set(lowerKey, String(value));
        }
      });

      const queryString = params.toString();
      const targetUrl = queryString ? `/shop?${queryString}` : '/shop';

      if (pathname === '/shop') {
        router.replace(targetUrl, { scroll: false });
      } else {
        router.push(targetUrl);
      }
    },
    [pathname, router, searchParams]
  );

  // Setters
  const setSearchQuery = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed && pathname !== '/shop') {
        return;
      }
      updateQueryParams({ search: trimmed ? trimmed : null });
    },
    [pathname, updateQueryParams]
  );

  const setCategory = useCallback(
    (cat: string | null) => {
      updateQueryParams({
        category: cat ? cat.toLowerCase() : null,
        subcategory: null,
        subCategory: null,
      });
    },
    [updateQueryParams]
  );

  const setSubCategory = useCallback(
    (subCat: string | null) => {
      updateQueryParams({ subcategory: subCat ? subCat.toLowerCase() : null, subCategory: null });
    },
    [updateQueryParams]
  );

  const setBrand = useCallback(
    (b: string | null) => {
      updateQueryParams({ brand: b ? b.toLowerCase() : null });
    },
    [updateQueryParams]
  );

  const setPriceRange = useCallback(
    (range: [number, number]) => {
      updateQueryParams({
        minPrice: range[0] > 0 ? range[0] : null,
        maxPrice: range[1] < 10000 ? range[1] : null,
      });
    },
    [updateQueryParams]
  );

  const toggleSize = useCallback(
    (size: ProductSize) => {
      const nextSizes = selectedSizes.includes(size)
        ? selectedSizes.filter((s) => s !== size)
        : [...selectedSizes, size];
      updateQueryParams({ sizes: nextSizes.length ? nextSizes.join(',') : null });
    },
    [selectedSizes, updateQueryParams]
  );

  const toggleFit = useCallback(
    (fit: ProductFit) => {
      const nextFits = selectedFits.includes(fit)
        ? selectedFits.filter((f) => f !== fit)
        : [...selectedFits, fit];
      updateQueryParams({ fits: nextFits.length ? nextFits.join(',') : null });
    },
    [selectedFits, updateQueryParams]
  );

  const toggleColor = useCallback(
    (color: string) => {
      const nextColors = selectedColors.includes(color)
        ? selectedColors.filter((c) => c !== color)
        : [...selectedColors, color];
      updateQueryParams({ colors: nextColors.length ? nextColors.join(',') : null });
    },
    [selectedColors, updateQueryParams]
  );

  const toggleTag = useCallback(
    (tag: ProductTag) => {
      const nextTags = selectedTags.includes(tag)
        ? selectedTags.filter((t) => t !== tag)
        : [...selectedTags, tag];
      updateQueryParams({ tags: nextTags.length ? nextTags.join(',') : null });
    },
    [selectedTags, updateQueryParams]
  );

  const setMinDiscount = useCallback(
    (pct: number | null) => {
      updateQueryParams({ minDiscount: pct && pct > 0 ? pct : null });
    },
    [updateQueryParams]
  );

  const toggleInStock = useCallback(() => {
    updateQueryParams({ inStock: inStockOnly ? null : 'true' });
  }, [inStockOnly, updateQueryParams]);

  const toggleOnSale = useCallback(() => {
    updateQueryParams({ onSale: onSaleOnly ? null : 'true' });
  }, [onSaleOnly, updateQueryParams]);

  const setSortBy = useCallback(
    (sort: SortOption) => {
      updateQueryParams({ sort: sort === 'Relevance' ? null : sort });
    },
    [updateQueryParams]
  );

  const clearAllFilters = useCallback(() => {
    if (pathname === '/shop') {
      router.replace('/shop', { scroll: false });
    } else {
      router.push('/shop');
    }
  }, [pathname, router]);

  // Compute filtered & sorted products
  const filteredProducts = useMemo(() => {
    let result = [...allProducts];

    // Search query match (multi-token matching for name, brand, color, category, subCategory, description)
    if (searchQuery.trim()) {
      result = result.filter((p) => matchesProductSearch(p, searchQuery));
    }

    // Category match (supports parent category or subcategory by slug, name, or ID)
    if (category) {
      const catLower = category.toLowerCase().trim();
      const matchedCat = apiCategories.find(
        (c) =>
          c.slug?.toLowerCase() === catLower ||
          c.name.toLowerCase() === catLower ||
          c.id === category
      );

      if (matchedCat) {
        if (matchedCat.parentCategoryId) {
          // If the query category is a subcategory, match against subCategory or subCategoryId
          result = result.filter(
            (p) =>
              p.subCategory?.toLowerCase() === matchedCat.name.toLowerCase() ||
              p.subCategory?.toLowerCase() === matchedCat.slug.toLowerCase() ||
              p.subCategoryId === matchedCat.id ||
              p.category?.toLowerCase() === matchedCat.name.toLowerCase()
          );
        } else {
          // If the query category is a parent category, match against category or categoryId or any child subcategories
          const childSubCategoryIds = new Set(
            apiCategories.filter((c) => c.parentCategoryId === matchedCat.id).map((c) => c.id)
          );
          const childSubCategoryNames = new Set(
            apiCategories
              .filter((c) => c.parentCategoryId === matchedCat.id)
              .map((c) => c.name.toLowerCase())
          );

          result = result.filter(
            (p) =>
              p.category?.toLowerCase() === matchedCat.name.toLowerCase() ||
              p.category?.toLowerCase() === matchedCat.slug.toLowerCase() ||
              p.categoryId === matchedCat.id ||
              (p.subCategoryId && childSubCategoryIds.has(p.subCategoryId)) ||
              (p.subCategory && childSubCategoryNames.has(p.subCategory.toLowerCase()))
          );
        }
      } else {
        // Fallback: match either category or subCategory loosely (name or slug format)
        const normalizedParam = catLower.replace(/[-\s]/g, '');
        result = result.filter((p) => {
          const pCatNorm = p.category?.toLowerCase().replace(/[-\s]/g, '') || '';
          const pSubNorm = p.subCategory?.toLowerCase().replace(/[-\s]/g, '') || '';
          return (
            p.category?.toLowerCase() === catLower ||
            p.subCategory?.toLowerCase() === catLower ||
            pCatNorm === normalizedParam ||
            pSubNorm === normalizedParam
          );
        });
      }
    }

    // SubCategory match
    if (subCategory) {
      const subLower = subCategory.toLowerCase().trim();
      const matchedSub = apiCategories.find(
        (c) =>
          c.slug?.toLowerCase() === subLower ||
          c.name.toLowerCase() === subLower ||
          c.id === subCategory
      );

      if (matchedSub) {
        result = result.filter(
          (p) =>
            p.subCategory?.toLowerCase() === matchedSub.name.toLowerCase() ||
            p.subCategory?.toLowerCase() === matchedSub.slug.toLowerCase() ||
            p.subCategoryId === matchedSub.id
        );
      } else {
        const normalizedSub = subLower.replace(/[-\s]/g, '');
        result = result.filter((p) => {
          const pSubNorm = p.subCategory?.toLowerCase().replace(/[-\s]/g, '') || '';
          return p.subCategory?.toLowerCase() === subLower || pSubNorm === normalizedSub;
        });
      }
    }

    // Brand match (supports brand slug, name, or ID)
    if (brand) {
      const brandLower = brand.toLowerCase().trim();
      const matchedBrand = apiBrands.find(
        (b) =>
          b.slug?.toLowerCase() === brandLower ||
          b.name.toLowerCase() === brandLower ||
          b.id.toLowerCase() === brandLower
      );

      if (matchedBrand) {
        result = result.filter(
          (p) =>
            p.brand?.toLowerCase() === matchedBrand.name.toLowerCase() ||
            p.brand?.toLowerCase() === matchedBrand.slug?.toLowerCase() ||
            (p as any).brandId === matchedBrand.id
        );
      } else {
        result = result.filter(
          (p) =>
            p.brand?.toLowerCase() === brandLower ||
            (p as any).brandId?.toLowerCase() === brandLower
        );
      }
    }

    // Price range match (no upper bound unless the user explicitly set one below the ceiling)
    const effectiveMax = hasMaxPrice ? maxPrice : Number.POSITIVE_INFINITY;
    if (minPrice > 0 || hasMaxPrice) {
      result = result.filter((p) => p.price >= minPrice && p.price <= effectiveMax);
    }

    // Sizes match (case-insensitive: server facets are upper-cased)
    if (selectedSizes.length > 0) {
      const wanted = new Set(selectedSizes.map(norm));
      result = result.filter((p) => p.sizes?.some((s) => wanted.has(norm(s))));
    }

    // Fits match
    if (selectedFits.length > 0) {
      const wanted = new Set(selectedFits.map(norm));
      result = result.filter((p) => !!p.fit && wanted.has(norm(p.fit)));
    }

    // Colors match: each card represents one colour, so match the card's own colour.
    // Cards without a specific colour (single/default variant) fall back to the product's colours.
    if (selectedColors.length > 0) {
      const wanted = new Set(selectedColors.map(norm));
      result = result.filter((p) =>
        p.currentColor
          ? wanted.has(norm(p.currentColor))
          : (p.colors || []).some((c) => wanted.has(norm(c)))
      );
    }

    // Tags match
    if (selectedTags.length > 0) {
      const wanted = new Set(selectedTags.map(norm));
      result = result.filter((p) => !!p.tag && wanted.has(norm(p.tag)));
    }

    if (featuredOnly) {
      result = result.filter((p) => p.isFeatured);
    }

    // In Stock Only
    if (inStockOnly) {
      result = result.filter((p) => p.inStock);
    }

    // On Sale / Offers Only
    if (onSaleOnly) {
      result = result.filter((p) => getProductDiscountPct(p) > 0 || !!p.offerSavings || (p.tag as string) === 'SALE' || p.tag === 'ON OFFER');
    }

    // Minimum discount percentage
    if (minDiscount > 0) {
      result = result.filter((p) => getProductDiscountPct(p) >= minDiscount);
    }

    // Sorting
    switch (sortBy) {
      case 'Availability':
        result.sort((a, b) => (b.inStock !== false ? 1 : 0) - (a.inStock !== false ? 1 : 0));
        break;
      case 'Best Selling':
        result.sort((a, b) => {
          const scoreA = (a as any).salesCount || (a.tag === 'BESTSELLER' ? 2 : (a.tag as string) === 'POPULAR' ? 1 : 0);
          const scoreB = (b as any).salesCount || (b.tag === 'BESTSELLER' ? 2 : (b.tag as string) === 'POPULAR' ? 1 : 0);
          return scoreB - scoreA;
        });
        break;
      case 'Alphabetically, A-Z':
        result.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'Alphabetically, Z-A':
        result.sort((a, b) => b.name.localeCompare(a.name));
        break;
      case 'Price, low to high':
      case 'Price: Low to High':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'Price, high to low':
      case 'Price: High to Low':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'Date, new to old':
      case 'Newest Arrivals':
        result.sort((a, b) => {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          if (timeA && timeB) return timeB - timeA;
          return (b.tag === 'NEW' ? 1 : 0) - (a.tag === 'NEW' ? 1 : 0);
        });
        break;
      case 'Date, old to new':
        result.sort((a, b) => {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          if (timeA && timeB) return timeA - timeB;
          return (a.tag === 'NEW' ? 1 : 0) - (b.tag === 'NEW' ? 1 : 0);
        });
        break;
      case '% Sale off':
      case 'Discount':
        result.sort((a, b) => {
          const discountPctA = a.originalPrice && a.originalPrice > a.price 
            ? ((a.originalPrice - a.price) / a.originalPrice) * 100 
            : (a.offerDiscountPct || 0);
          const discountPctB = b.originalPrice && b.originalPrice > b.price 
            ? ((b.originalPrice - b.price) / b.originalPrice) * 100 
            : (b.offerDiscountPct || 0);
          return discountPctB - discountPctA;
        });
        break;
      default:
        break;
    }

    return result;
  }, [
    allProducts,
    searchQuery,
    category,
    subCategory,
    brand,
    minPrice,
    maxPrice,
    hasMaxPrice,
    minDiscount,
    selectedSizes,
    selectedFits,
    selectedColors,
    selectedTags,
    inStockOnly,
    onSaleOnly,
    featuredOnly,
    sortBy,
    apiCategories,
    apiBrands,
  ]);

  // Count active filters
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (searchQuery) count++;
    if (category) count++;
    if (subCategory) count++;
    if (brand) count++;
    if (minPrice > 0 || hasMaxPrice) count++;
    if (inStockOnly) count++;
    if (onSaleOnly) count++;
    if (featuredOnly) count++;
    if (minDiscount > 0) count++;
    count += selectedSizes.length;
    count += selectedFits.length;
    count += selectedColors.length;
    count += selectedTags.length;
    return count;
  }, [
    searchQuery,
    category,
    subCategory,
    brand,
    minPrice,
    hasMaxPrice,
    minDiscount,
    inStockOnly,
    onSaleOnly,
    selectedSizes,
    selectedFits,
    selectedColors,
    selectedTags,
  ]);

  return {
    searchQuery,
    category,
    subCategory,
    brand,
    minPrice,
    maxPrice,
    selectedSizes,
    selectedFits,
    selectedColors,
    selectedTags,
    inStockOnly,
    onSaleOnly,
    minDiscount,
    sortBy,
    allProducts,
    filteredProducts,
    filterFacets,
    isFacetsLoading,
    isLoading: isProductsLoading,
    isError: isProductsError,
    refetch: refetchProducts,
    activeFilterCount,
    availableSizes,
    availableFits,
    availableColors,
    availableTags,
    setSearchQuery,
    setCategory,
    setSubCategory,
    setBrand,
    setPriceRange,
    toggleSize,
    toggleFit,
    toggleColor,
    toggleTag,
    toggleInStock,
    toggleOnSale,
    setMinDiscount,
    setSortBy,
    clearAllFilters,
  };
}
