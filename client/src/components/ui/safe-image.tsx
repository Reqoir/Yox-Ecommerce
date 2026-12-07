'use client';

import React, { useState, useEffect } from 'react';
import Image, { type ImageProps } from 'next/image';
import {
  DEFAULT_PRODUCT_FALLBACK,
  resolveSafeImageUrl,
} from '@/lib/image-fallback';

export interface SafeImageProps extends Omit<ImageProps, 'src' | 'onError'> {
  src?: string | null;
  category?: string | null;
  fallbackSrc?: string;
  onError?: React.ReactEventHandler<HTMLImageElement>;
}

/**
 * Reusable Next.js Image wrapper with single-shot local fallback protection.
 * Prevents broken-image icons and infinite fallback loops while preserving
 * valid Cloudinary and local assets.
 */
export function SafeImage({
  src,
  alt,
  category,
  fallbackSrc,
  onError,
  ...rest
}: SafeImageProps) {
  const fallback = resolveSafeImageUrl(fallbackSrc || DEFAULT_PRODUCT_FALLBACK, { category });
  const initialSrc = resolveSafeImageUrl(src, { category, fallback });

  const [imgSrc, setImgSrc] = useState<string>(initialSrc);
  const [didFallback, setDidFallback] = useState<boolean>(false);

  useEffect(() => {
    setImgSrc(resolveSafeImageUrl(src, { category, fallback }));
    setDidFallback(false);
  }, [src, category, fallback]);

  return (
    <Image
      {...rest}
      src={imgSrc}
      alt={alt || 'YOX Fashion'}
      onError={(e) => {
        if (!didFallback && imgSrc !== fallback) {
          setDidFallback(true);
          setImgSrc(fallback);
        }
        onError?.(e);
      }}
    />
  );
}
