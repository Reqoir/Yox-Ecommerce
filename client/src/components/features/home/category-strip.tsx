'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { categoryApi, Category } from '@/api/admin/categories';
import { Skeleton } from '@/components/ui/skeleton';
import { resolveSafeImageUrl } from '@/lib/image-fallback';

export function CategoryStrip() {
  const [categories, setCategories] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchCategories = async () => {
      try {
        const data = await categoryApi.getAll();
        // Filter out inactive categories and subcategories (only show parent categories)
        const mapped = data
          .filter(cat => cat.isActive && !cat.parentCategoryId)
          .map((cat) => ({
            name: cat.name,
            slug: cat.slug,
            img: resolveSafeImageUrl(cat.image, { category: cat.name }),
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

  if (isLoading) {
    return (
      <div className="w-full bg-white border-b animate-in fade-in duration-500">
        <div className="w-full lg:w-[98%] lg:max-w-[1500px] px-4 lg:px-0 mx-auto flex overflow-x-auto lg:flex-wrap items-center justify-start lg:justify-center gap-8 lg:gap-12 py-6 lg:py-8 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="flex flex-col items-center gap-2 flex-shrink-0 snap-center">
              <Skeleton className="w-20 h-20 rounded-none border border-gray-100 shadow-sm" />
              <Skeleton className="h-3 w-16 rounded-none mt-1" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Hide entirely if no categories (but not loading)
  if (categories.length === 0) {
    return null;
  }

  return (
    <div className="w-full bg-white border-b">
      <div className="w-full lg:w-[98%] lg:max-w-[1500px] px-4 lg:px-0 mx-auto flex overflow-x-auto lg:flex-wrap items-center justify-start lg:justify-center gap-8 lg:gap-12 py-6 lg:py-8 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {categories.map((category) => (
          <Link 
            href={`/shop?category=${category.slug}`} 
            key={category.slug}
            className="flex flex-col items-center gap-2 group flex-shrink-0 snap-center"
          >
            <div className="w-20 h-20 overflow-hidden rounded-none border border-gray-100 shadow-sm group-hover:border-[#1A2E4C] transition-colors">
              <img 
                src={category.img} 
                alt={category.name} 
                className="w-full h-full object-cover object-top group-hover:scale-110 transition-transform duration-300"
              />
            </div>
            <span className="text-xs font-bold text-gray-800 tracking-wide group-hover:text-[#1A2E4C] transition-colors">{category.name}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
