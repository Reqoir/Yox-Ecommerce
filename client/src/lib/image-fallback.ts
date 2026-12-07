import { optimizeCloudinaryUrl } from '@/lib/utils';

export const DEFAULT_PRODUCT_FALLBACK = '/images/placeholders/product-fallback.jpeg';
export const DEFAULT_CATEGORY_FALLBACK = '/images/placeholders/category-fallback.jpeg';
export const DEFAULT_BANNER_FALLBACK = '/images/placeholders/banner-fallback.jpg';

const CATEGORY_FALLBACK_RULES: Array<{ pattern: RegExp; src: string }> = [
  { pattern: /t-?shirt|tee|polo/i, src: '/images/categories/tshirt.webp' },
  { pattern: /jean|denim/i, src: '/images/products/jeans/jeans-1.jpg' },
  { pattern: /pant|trouser|chino|cargo|jogger|short|bottom/i, src: '/images/categories/pants.webp' },
  { pattern: /hoodie|sweatshirt|pullover/i, src: '/images/categories/hoodies.webp' },
  { pattern: /jacket|blazer|coat|outerwear/i, src: '/images/categories/jacket.webp' },
  { pattern: /accessor|watch|sunglass|belt|wallet|bag|cap|hat|ring|shoe|footwear/i, src: '/images/categories/accessories.webp' },
  { pattern: /shirt|oxford|linen|formal|casual/i, src: '/images/categories/shirt.jpeg' },
];

export function isDisallowedImageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return true;
  if (lower.startsWith('data:') && !lower.startsWith('data:image/')) return true;

  if (
    lower.includes('unsplash.com') ||
    lower.includes('placehold.co') ||
    lower.includes('via.placeholder.com')
  ) {
    return true;
  }

  return false;
}

export function getCategoryFallbackImage(category?: string | null): string {
  if (!category || typeof category !== 'string') {
    return DEFAULT_PRODUCT_FALLBACK;
  }
  const match = CATEGORY_FALLBACK_RULES.find((rule) => rule.pattern.test(category));
  return match ? match.src : DEFAULT_PRODUCT_FALLBACK;
}

export interface ResolveImageOptions {
  category?: string | null;
  fallback?: string;
  width?: number;
}

/**
 * Resolves a product/category/banner image URL safely:
 * - Preserves valid Cloudinary URLs (with optimization), local `/images/...` paths, and `blob:` / `data:image/` URLs.
 * - Replaces missing, invalid, or legacy Unsplash/placeholder URLs with a local category-aware fallback.
 */
export function resolveSafeImageUrl(
  url?: string | null,
  options?: ResolveImageOptions
): string {
  const fallback =
    options?.fallback ||
    (options?.category ? getCategoryFallbackImage(options.category) : DEFAULT_PRODUCT_FALLBACK);

  if (isDisallowedImageUrl(url)) {
    return fallback;
  }

  const trimmed = url!.trim();

  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  if (trimmed.startsWith('/')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    if (parsed.hostname.includes('res.cloudinary.com')) {
      return optimizeCloudinaryUrl(trimmed, options?.width);
    }
    return trimmed;
  } catch {
    return fallback;
  }
}

export function resolveSafeImageList(
  urls?: Array<string | null | undefined> | null,
  options?: ResolveImageOptions
): string[] {
  const fallback =
    options?.fallback ||
    (options?.category ? getCategoryFallbackImage(options.category) : DEFAULT_PRODUCT_FALLBACK);

  if (!Array.isArray(urls) || urls.length === 0) {
    return [fallback];
  }

  const resolved = urls
    .filter((u): u is string => Boolean(u && !isDisallowedImageUrl(u)))
    .map((u) => resolveSafeImageUrl(u, options));

  const unique = Array.from(new Set(resolved));
  return unique.length > 0 ? unique : [fallback];
}
