'use client';

import React, { useRef } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { SkeletonProductCard } from '@/components/features/shop/skeleton-product-card';
import { SafeImage } from '@/components/ui/safe-image';
import { getColorHex } from '@/constants/products';

export interface HomeRailProduct {
  id: string;
  name: string;
  price: string;
  comparePrice: string | null;
  badge: string | null;
  badgeColor: string;
  image: string;
  secondImage: string | null;
  href: string;
  colors: string[];
  isOutOfStock: boolean;
}

interface HomeProductRailProps {
  title: string;
  viewAllHref: string;
  products: HomeRailProduct[];
  isLoading: boolean;
}

export function HomeProductRail({ title, viewAllHref, products, isLoading }: HomeProductRailProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const scrollByDir = (direction: -1 | 1) => {
    scrollContainerRef.current?.scrollBy({ left: direction * 300, behavior: 'smooth' });
  };

  if (!isLoading && products.length === 0) {
    return null;
  }

  return (
    <section className="w-full py-8 sm:py-16 bg-white overflow-hidden">
      <div className="w-[98%] max-w-[1500px] mx-auto px-4 sm:px-0">
        <div className="flex items-center justify-between gap-3 mb-5 sm:mb-8">
          <h2 className="text-lg md:text-2xl lg:text-3xl font-bold text-gray-900 tracking-wide uppercase">
            {title}
          </h2>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Link
              href={viewAllHref}
              className="h-7 sm:h-8 px-2.5 sm:px-3 inline-flex items-center text-[10px] sm:text-[11px] font-bold uppercase tracking-wider border border-gray-900 text-gray-900 hover:bg-gray-900 hover:text-white transition-colors"
            >
              View All
            </Link>
            <button
              type="button"
              onClick={() => scrollByDir(-1)}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-none bg-[#EFECE8] hover:bg-gray-300 flex items-center justify-center text-gray-600 hover:text-gray-900 transition-colors cursor-pointer"
              aria-label="Scroll left"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => scrollByDir(1)}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-none bg-[#EFECE8] hover:bg-gray-300 flex items-center justify-center text-gray-600 hover:text-gray-900 transition-colors cursor-pointer"
              aria-label="Scroll right"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          className="flex overflow-x-auto gap-3 sm:gap-4 md:gap-6 pb-3 sm:pb-4 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden animate-in fade-in duration-500"
        >
          {isLoading
            ? Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="flex-shrink-0 w-[160px] sm:w-[220px] md:w-[280px] lg:w-[calc(25%-18px)] snap-start">
                  <SkeletonProductCard />
                </div>
              ))
            : products.map((product) => (
                <div key={product.id} className="flex-shrink-0 w-[160px] sm:w-[220px] md:w-[280px] lg:w-[calc(25%-18px)] snap-start group">
                  <Link href={product.href} className="block">
                    <div className="relative aspect-[3/4] bg-[#F2F2F2] mb-3 overflow-hidden rounded-none">
                      <SafeImage
                        src={product.image}
                        alt={product.name}
                        category={product.name}
                        fill
                        sizes="(max-width: 768px) 260px, (max-width: 1024px) 300px, 25vw"
                        className={`object-cover object-center transition-all duration-500 group-hover:scale-[1.03] ${
                          product.isOutOfStock ? 'grayscale contrast-110 brightness-[0.78]' : ''
                        } ${
                          product.secondImage && product.secondImage !== product.image ? 'lg:group-hover:opacity-0' : ''
                        }`}
                      />
                      {product.secondImage && product.secondImage !== product.image && (
                        <SafeImage
                          src={product.secondImage}
                          alt={`${product.name} alternate view`}
                          category={product.name}
                          fill
                          sizes="(max-width: 768px) 260px, (max-width: 1024px) 300px, 25vw"
                          className={`object-cover object-center opacity-0 lg:group-hover:opacity-100 transition-all duration-500 group-hover:scale-[1.03] pointer-events-none ${
                            product.isOutOfStock ? 'grayscale contrast-110 brightness-[0.78]' : ''
                          }`}
                        />
                      )}

                      {product.isOutOfStock ? (
                        <div className="absolute top-3 left-3 bg-black text-white px-2 py-1 text-[9px] font-black uppercase tracking-widest rounded-none shadow-xs z-10">
                          SOLD OUT
                        </div>
                      ) : product.badge ? (
                        <div className="absolute top-3 left-3 bg-white px-2 py-1 text-[10px] font-bold rounded-none shadow-xs z-10">
                          <span className={product.badgeColor || 'text-gray-800'}>{product.badge}</span>
                        </div>
                      ) : null}

                      <div className="absolute bottom-3 right-3 w-7 h-7 bg-white/80 rounded-none hidden lg:flex items-center justify-center text-gray-700 opacity-0 group-hover:opacity-100 transition-opacity duration-300 shadow-xs">
                        <Eye size={14} />
                      </div>
                    </div>

                    <div className="space-y-1.5 px-1">
                      <h3 className="text-[13px] font-medium text-gray-800 line-clamp-1 truncate">
                        {product.name}
                      </h3>
                      <div className="flex items-center gap-2 text-[11px] text-gray-600">
                        <span className={`font-bold ${product.isOutOfStock ? 'text-gray-500' : 'text-gray-900'}`}>₹{product.price || 0} INR</span>
                        {product.comparePrice && !product.isOutOfStock && (
                          <span className="text-gray-400 line-through">₹{product.comparePrice}</span>
                        )}
                        {product.isOutOfStock && (
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                            Sold Out
                          </span>
                        )}
                      </div>
                      {product.colors && product.colors.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 mb-0.5">
                          {product.colors.slice(0, 4).map((c: string) => (
                            <div
                              key={c}
                              title={c}
                              className="w-2 h-2 shadow-xs shrink-0"
                              style={{ backgroundColor: getColorHex(c) }}
                            />
                          ))}
                          {product.colors.length > 4 && (
                            <span className="text-[9px] font-medium text-gray-500 ml-0.5">
                              +{product.colors.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </Link>
                </div>
              ))}
        </div>
      </div>
    </section>
  );
}
