import type { BackendProduct } from '@/lib/api/products';

export function getServerApiBase(): string {
  return (
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:5001/api/v1'
  ).replace(/\/$/, '');
}

export function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://yoxfashion.in').replace(/\/$/, '');
}

export function toAbsoluteUrl(urlOrPath: string | null | undefined, siteUrl: string): string | null {
  if (!urlOrPath || !urlOrPath.trim()) return null;
  const trimmed = urlOrPath.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  try {
    return new URL(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, siteUrl).toString();
  } catch {
    return null;
  }
}

export async function getServerProduct(rawId: string): Promise<BackendProduct | null> {
  const decodedId = decodeURIComponent(rawId || '').trim();
  if (!decodedId) return null;

  const apiBase = getServerApiBase();
  const candidates = decodedId.includes('__')
    ? [decodedId, decodedId.split('__')[0]]
    : [decodedId];

  for (const candidate of candidates) {
    try {
      const res = await fetch(`${apiBase}/products/${encodeURIComponent(candidate)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;
      const json = await res.json();
      if (json?.data) {
        return json.data as BackendProduct;
      }
    } catch {
      // Fall back to client-side fetch if SSR request fails
    }
  }

  return null;
}

export function resolveShareImage(
  product: BackendProduct,
  colorParam?: string,
  siteUrl = getSiteUrl(),
): string | null {
  const variants = Array.isArray(product.variants) ? product.variants : [];

  if (colorParam) {
    const matched = variants.find(
      (variant) =>
        variant.color &&
        variant.color.trim().toLowerCase() === colorParam.trim().toLowerCase() &&
        variant.images &&
        variant.images.length > 0,
    );
    const colorImg = toAbsoluteUrl(matched?.images?.[0], siteUrl);
    if (colorImg) return colorImg;
  }

  const thumbnailImg = toAbsoluteUrl(product.thumbnail, siteUrl);
  if (thumbnailImg) return thumbnailImg;

  const defaultVariant = variants.find((variant) => variant.isDefault && variant.images?.length) || variants.find((variant) => variant.images?.length);
  return toAbsoluteUrl(defaultVariant?.images?.[0], siteUrl);
}

export function shareImagePath(id: string, color?: string): string {
  const path = `/product/${encodeURIComponent(id)}/share-image`;
  if (!color?.trim()) return path;
  return `${path}?color=${encodeURIComponent(color.trim())}`;
}
