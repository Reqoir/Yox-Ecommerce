import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { ProductDetailClient } from './product-detail-client';
import { getServerProduct, getSiteUrl, shareImagePath } from '@/lib/product-share';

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

  const siteUrl = getSiteUrl();
  const title = product.seoTitle?.trim() || `${product.name} | YOX Apparel`;
  const description =
    product.seoDescription?.trim() ||
    product.shortDescription?.trim() ||
    product.description?.trim() ||
    `Shop ${product.name} online at YOX.`;
  const shareImage = new URL(
    shareImagePath(product.slug || id, resolvedSearch?.color),
    siteUrl,
  ).toString();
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
                width: 1000,
                height: 1000,
                type: 'image/jpeg',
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
