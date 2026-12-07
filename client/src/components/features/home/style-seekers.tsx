'use client';

import React, { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import Image from 'next/image';
import { categoryApi } from '@/api/admin/categories';
import { Skeleton } from '@/components/ui/skeleton';

export function StyleSeekers() {
  const [categories, setCategories] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const pausedRef = useRef(false);

  useEffect(() => {
    const fetchCategories = async () => {
      try {
        const data = await categoryApi.getAll();
        // Filter out inactive categories and subcategories (only show parent categories)
        const mapped = data
          .filter(cat => cat.isActive && !cat.parentCategoryId)
          .map((cat, index) => ({
            id: cat.id,
            slug: cat.slug,
            label: cat.name.toUpperCase(),
            image: cat.image || 'https://placehold.co/400x600?text=No+Image',
            height: index % 2 === 0 ? 'h-[225px] sm:h-[450px]' : 'h-[150px] sm:h-[300px]',
          }));
        
        setCategories(mapped);
      } catch (error) {
        console.error('Failed to fetch categories', error);
      } finally {
        setIsLoading(false);
      }
    };
    
    fetchCategories();
  }, []);

  // Triple items list to provide infinite continuous scrolling in both directions
  const scrollItems = categories.length > 0 ? [...categories, ...categories, ...categories] : [];

  // Phones round scrollLeft to whole pixels, so a 0.8px step never moves.
  // Keep the position in a number and write the full value each frame.
  useEffect(() => {
    if (categories.length === 0) return;

    const container = scrollContainerRef.current;
    if (container) {
      const oneThird = container.scrollWidth / 3;
      if (container.scrollLeft < 1 && oneThird > 0) {
        container.scrollLeft = oneThird;
      }
      offsetRef.current = container.scrollLeft;
    }

    let animationFrameId = 0;

    const autoScroll = () => {
      const track = scrollContainerRef.current;
      if (track && !pausedRef.current) {
        offsetRef.current += 0.7;
        const oneThird = track.scrollWidth / 3;
        if (oneThird > 0 && offsetRef.current >= oneThird * 2) {
          offsetRef.current -= oneThird;
        }
        track.scrollLeft = offsetRef.current;
      }
      animationFrameId = requestAnimationFrame(autoScroll);
    };

    animationFrameId = requestAnimationFrame(autoScroll);

    return () => cancelAnimationFrame(animationFrameId);
  }, [categories]);

  const syncOffset = () => {
    if (scrollContainerRef.current) {
      offsetRef.current = scrollContainerRef.current.scrollLeft;
    }
  };

  const handleScroll = (direction: 'left' | 'right') => {
    const track = scrollContainerRef.current;
    if (!track) return;
    const oneThird = track.scrollWidth / 3;
    offsetRef.current += direction === 'left' ? -260 : 260;
    if (oneThird > 0 && offsetRef.current >= oneThird * 2) offsetRef.current -= oneThird;
    if (oneThird > 0 && offsetRef.current < 0) offsetRef.current += oneThird;
    track.scrollLeft = offsetRef.current;
  };

  if (isLoading) {
    return (
      <section className="w-full py-8 sm:py-16 bg-white overflow-hidden">
        <div className="w-[98%] max-w-[1500px] mx-auto px-4 md:px-8 mb-5 sm:mb-8">
          <Skeleton className="h-7 w-48 bg-gray-200" />
        </div>
        <div className="flex items-end gap-3 sm:gap-4 px-4 md:px-8 overflow-hidden pb-[2px]">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton
              key={i}
              className={`flex-shrink-0 w-[160px] sm:w-[240px] md:w-[280px] lg:w-[320px] ${
                i % 2 === 0 ? 'h-[225px] sm:h-[450px]' : 'h-[150px] sm:h-[300px]'
              } bg-gray-200 rounded-none`}
            />
          ))}
        </div>
      </section>
    );
  }

  if (categories.length === 0) return null;

  return (
    <section className="w-full py-8 sm:py-16 bg-white overflow-hidden">
      {/* Header Section with SHOP BY CATEGORY Title and Sliding Navigation Arrows */}
      <div className="w-[98%] max-w-[1500px] mx-auto px-4 sm:px-0 mb-5 sm:mb-8 flex items-center justify-between">
        <h2 className="text-lg md:text-2xl lg:text-3xl font-bold text-gray-900 tracking-wide uppercase">
          SHOP BY CATEGORY
        </h2>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => handleScroll('left')}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-none bg-[#EFECE8] hover:bg-gray-300 flex items-center justify-center text-gray-800 transition-colors cursor-pointer"
            aria-label="Scroll left"
          >
            <ChevronLeft size={18} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={() => handleScroll('right')}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-none bg-[#EFECE8] hover:bg-gray-300 flex items-center justify-center text-gray-800 transition-colors cursor-pointer"
            aria-label="Scroll right"
          >
            <ChevronRight size={18} strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Auto-sliding and manual scrollable category card track */}
      <div 
        ref={scrollContainerRef}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') pausedRef.current = true;
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') {
            syncOffset();
            pausedRef.current = false;
          }
        }}
        onPointerDown={() => {
          pausedRef.current = true;
        }}
        onPointerUp={() => {
          syncOffset();
          pausedRef.current = false;
        }}
        onPointerCancel={() => {
          syncOffset();
          pausedRef.current = false;
        }}
        className="flex touch-pan-x overflow-x-auto items-end gap-3 sm:gap-4 px-4 md:px-8 pb-[2px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {scrollItems.map((category, index) => (
          <Link
            key={`${category.id}-${index}`}
            href={`/shop?category=${category.slug}`}
            className={`relative flex-shrink-0 w-[160px] sm:w-[240px] md:w-[280px] lg:w-[320px] ${category.height} group overflow-hidden bg-gray-100 cursor-pointer rounded-none block`}
          >
            {/* Image */}
            <Image
              src={category.image}
              alt={category.label}
              fill
              sizes="(max-width: 640px) 160px, (max-width: 768px) 240px, (max-width: 1024px) 280px, 320px"
              className="object-cover transition-transform duration-700 group-hover:scale-105"
            />
            
            {/* Gradient Overlay for Text Readability */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-80" />

            {/* Bottom Content */}
            <div className="absolute bottom-0 left-0 right-0 p-2.5 sm:p-4 flex items-center justify-between z-10">
              <span className="text-white font-bold tracking-wide text-[11px] sm:text-base truncate pr-1">
                {category.label}
              </span>
              <div className="w-6 h-6 sm:w-8 sm:h-8 bg-white rounded-none flex items-center justify-center text-gray-900 hover:scale-110 transition-transform shadow-sm shrink-0">
                <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.5} />
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
