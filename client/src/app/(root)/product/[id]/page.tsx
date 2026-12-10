import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ProductDetailClient } from './product-detail-client';
import { getServerProduct, getSiteUrl, resolveShareImage, shareImageType } from '@/lib/product-share';

async function resolveSiteUrl(): Promise<string> {
  try {
    const headerList = await headers();
    const host = (headerList.get('x-forwarded-host') || headerList.get('host') || '').split(',')[0].trim();
    if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      const proto = (headerList.get('x-forwarded-proto') || 'https').split(',')[0].trim();
      return `${proto}://${host}`;
    }
  } catch {
    // Metadata can still use the configured public site address.
  }
  return getSiteUrl() === 'https://yoxfashion.in' ? 'https://yoxfashion.com' : getSiteUrl();
}

const getProduct = cache(getServerProduct);

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ color?: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const resolvedSearch = await searchParams;
  const product = await getProduct(id);

  if (!product) {
    return {
      title: 'Product | YOX Apparel',
      description: 'Explore premium apparel and essentials at YOX.',
    };
  }

  const siteUrl = await resolveSiteUrl();
  const color = resolvedSearch?.color?.trim();
  const title = product.seoTitle?.trim() || `${product.name} | YOX Apparel`;
  const description =
    product.seoDescription?.trim() ||
    product.shortDescription?.trim() ||
    product.description?.trim() ||
    `Shop ${product.name} online at YOX.`;
  const shareImage = resolveShareImage(product, color, siteUrl);
  const canonicalUrl = `${siteUrl}/product/${encodeURIComponent(product.slug || id)}${
    color ? `?color=${encodeURIComponent(color)}` : ''
  }`;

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
                secureUrl: shareImage,
                alt: color ? `${product.name} — ${color}` : product.name,
                width: 1200,
                height: 1600,
                type: shareImageType(shareImage),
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
  const initialProduct = await getProduct(id);

  return (
    <Suspense fallback={null}>
      <ProductDetailClient productId={id} initialProduct={initialProduct} />
    </Suspense>
  );
}
