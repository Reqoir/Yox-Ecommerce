import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import type { BackendProduct } from '@/lib/api/products';
import { ProductDetailClient } from './product-detail-client';

function getServerApiBase(): string {
  return (
    process.env.INTERNAL_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:5001/api/v1'
  ).replace(/\/$/, '');
}

function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://yoxfashion.in').replace(/\/$/, '');
}

function toAbsoluteUrl(urlOrPath: string | null | undefined, siteUrl: string): string | null {
  if (!urlOrPath || !urlOrPath.trim()) return null;
  const trimmed = urlOrPath.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  try {
    return new URL(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, siteUrl).toString();
  } catch {
    return null;
  }
}

const getServerProduct = cache(async (rawId: string): Promise<BackendProduct | null> => {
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
});

function resolveShareImage(
  product: BackendProduct,
  colorParam?: string,
  siteUrl = getSiteUrl(),
): string | null {
  const variants = Array.isArray(product.variants) ? product.variants : [];

  if (colorParam) {
    const matched = variants.find(
      (v) =>
        v.color &&
        v.color.trim().toLowerCase() === colorParam.trim().toLowerCase() &&
        v.images &&
        v.images.length > 0,
    );
    const colorImg = toAbsoluteUrl(matched?.images?.[0], siteUrl);
    if (colorImg) return colorImg;
  }

  const thumbnailImg = toAbsoluteUrl(product.thumbnail, siteUrl);
  if (thumbnailImg) return thumbnailImg;

  const defaultVariant = variants.find((v) => v.isDefault && v.images?.length) || variants.find((v) => v.images?.length);
  return toAbsoluteUrl(defaultVariant?.images?.[0], siteUrl);
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ color?: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const resolvedSearch = await searchParams;
  const product = await getServerProduct(id);

  if (!product) {
    return {
      title: 'Product | YOX Apparel',
      description: 'Explore premium apparel and essentials at YOX.',
    };
  }

  const siteUrl = getSiteUrl();
  const title = product.seoTitle?.trim() || `${product.name} | YOX Apparel`;
  const description =
    product.seoDescription?.trim() ||
    product.shortDescription?.trim() ||
    product.description?.trim() ||
    `Shop ${product.name} online at YOX.`;
  const shareImage = resolveShareImage(product, resolvedSearch?.color, siteUrl);
  const canonicalUrl = `${siteUrl}/product/${encodeURIComponent(product.slug || id)}`;

  return {
    title: { absolute: title },
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonicalUrl,
      siteName: 'YOX Ecommerce',
      ...(shareImage
        ? {
            images: [
              {
                url: shareImage,
                alt: product.name,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: shareImage ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(shareImage ? { images: [shareImage] } : {}),
    },
  };
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const initialProduct = await getServerProduct(id);

  return (
    <Suspense fallback={null}>
      <ProductDetailClient productId={id} initialProduct={initialProduct} />
    </Suspense>
  );
}
