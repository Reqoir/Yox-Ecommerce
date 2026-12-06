'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronRight, Scissors, Ruler, Truck, RefreshCw } from 'lucide-react';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';

export default function AboutPage() {
  const { config } = useStoreSettingsStore();
  const returnWindow = config.returnWindowDays ?? 7;

  return (
    <div className="min-h-screen bg-white text-gray-900">
      <div className="border-b border-gray-200 bg-white">
        <div className="w-[95%] max-w-7xl mx-auto py-3 text-xs text-gray-500 flex items-center gap-2">
          <Link href="/" className="hover:text-black transition-colors">Home</Link>
          <ChevronRight size={13} className="text-gray-400" />
          <span className="text-gray-900 font-medium">About us</span>
        </div>
      </div>

      <section className="bg-white border-b border-gray-200">
        <div className="w-[95%] max-w-7xl mx-auto py-12 sm:py-20">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-gray-500 mb-3">YOX Men&apos;s Fashion</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-gray-900 max-w-3xl leading-snug">
            Clothes cut for everyday wear, with the care label written in plain language.
          </h1>
          <p className="mt-5 max-w-2xl text-sm sm:text-base text-gray-600 leading-relaxed">
            YOX is a men&apos;s store. Shirts, tees, trousers, outerwear, and the pieces that finish them.
            Each product page lists the fabric, the fit, and the wash symbols that match the garment.
          </p>
          <div className="mt-8 flex flex-col sm:flex-row gap-3">
            <Link href="/shop" className="inline-flex items-center justify-center h-11 px-6 bg-black text-white text-xs font-bold uppercase tracking-wider hover:bg-neutral-800">
              Shop the collection
            </Link>
          </div>
        </div>
      </section>

      <section className="w-[95%] max-w-7xl mx-auto py-12 sm:py-16 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { icon: Scissors, title: 'Fabric first', copy: 'Cotton, linen, denim, and fleece are named on the product, with washing instructions that follow the cloth.' },
          { icon: Ruler, title: 'A stated fit', copy: 'Regular, relaxed, and tailored cuts are described through the shoulder, chest, and waist so the size you order is the size you expect.' },
          { icon: Truck, title: 'Free shipping', copy: 'Delivery across India is included. There is no minimum order and no shipping line added at checkout.' },
          { icon: RefreshCw, title: `${returnWindow}-day returns`, copy: 'Unworn pieces with tags attached can come back within the return window printed on the policy page.' },
        ].map((item) => (
          <article key={item.title} className="border border-gray-200 bg-white p-5">
            <item.icon size={20} strokeWidth={1.75} />
            <h2 className="mt-4 text-sm font-bold uppercase tracking-wider">{item.title}</h2>
            <p className="mt-2 text-xs text-gray-600 leading-relaxed">{item.copy}</p>
          </article>
        ))}
      </section>

      <section id="stores" className="bg-white border-y border-gray-200">
        <div className="w-[95%] max-w-7xl mx-auto py-12 sm:py-16 grid lg:grid-cols-2 gap-10">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Talk to the store</h2>
            <p className="mt-3 text-sm text-gray-600 leading-relaxed max-w-md">
              Questions about an order, a size, or a wash instruction go to the same desk that packs the clothes.
            </p>
          </div>
          <div className="bg-white border border-gray-200 p-6 space-y-3 text-sm">
            {config.supportPhone && (
              <p><span className="text-gray-500">Phone · </span><a className="font-semibold hover:underline" href={`tel:${config.supportPhone}`}>{config.supportPhone}</a></p>
            )}
            {config.supportEmail && (
              <p><span className="text-gray-500">Email · </span><a className="font-semibold hover:underline" href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a></p>
            )}
            {config.storeAddress && (
              <p><span className="text-gray-500">Studio · </span><span className="font-semibold">{config.storeAddress}</span></p>
            )}
            <Link href="/help-centre" className="inline-flex pt-2 text-xs font-bold uppercase tracking-wider underline underline-offset-4">
              Visit the help centre
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
