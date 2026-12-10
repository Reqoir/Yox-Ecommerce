import type { BackendProduct } from '@/lib/api/products';

export function getServerApiBases(): string[] {
  const candidates = [
    process.env.INTERNAL_API_URL,
    process.env.NEXT_PUBLIC_API_URL,
    'https://api.yoxfashion.com/api/v1',
    'http://localhost:5001/api/v1',
  ];
  const seen = new Set<string>();
  const bases: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const base = candidate.replace(/\/$/, '');
    if (seen.has(base)) continue;
    seen.add(base);
    bases.push(base);
  }
  return bases;
}

export function getServerApiBase(): string {
  return getServerApiBases()[0];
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

  const idCandidates = decodedId.includes('__')
    ? [decodedId, decodedId.split('__')[0]]
    : [decodedId];

  for (const apiBase of getServerApiBases()) {
    for (const candidate of idCandidates) {
      try {
        const res = await fetch(`${apiBase}/products/${encodeURIComponent(candidate)}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) continue;
        const json = await res.json();
        if (json?.data) {
          return json.data as BackendProduct;
        }
      } catch {
        // Try the next API address. The storefront still loads the product in the browser.
      }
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

export function shareImageType(url: string): string {
  if (/\.png($|\?)/i.test(url)) return 'image/png';
  if (/\.webp($|\?)/i.test(url)) return 'image/webp';
  if (/\.gif($|\?)/i.test(url)) return 'image/gif';
  return 'image/jpeg';
}

export function shareImagePath(id: string, color?: string): string {
  const path = `/product/${encodeURIComponent(id)}/share-image`;
  if (!color?.trim()) return path;
  return `${path}?color=${encodeURIComponent(color.trim())}`;
}
