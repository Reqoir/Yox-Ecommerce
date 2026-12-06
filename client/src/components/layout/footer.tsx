"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  Mail,
  Phone,
  MapPin,
  Check,
  Clock,
  X,
  Navigation,
  ExternalLink,
  ChevronDown,
  Heart
} from 'lucide-react';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';
import { useAuthStore } from '@/store/useAuthStore';
import {
  FaFacebook,
  FaInstagram,
  FaCcVisa,
  FaCcMastercard,
  FaCcAmex,
  FaCcPaypal,
  FaCcDiscover,
  FaCcDinersClub
} from 'react-icons/fa';

function helpHref(hash?: string) {
  return hash ? `/help-centre#${hash}` : '/help-centre';
}

function openHelpBranch(hash?: string) {
  return (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (window.location.pathname !== '/help-centre') return;
    event.preventDefault();
    if (!hash) {
      if (window.location.hash) window.location.href = '/help-centre';
      return;
    }
    if (window.location.hash !== `#${hash}`) {
      window.location.hash = hash;
    }
  };
}

export function Footer() {
  const { config } = useStoreSettingsStore();
  const { isAuthenticated } = useAuthStore();
  const [email, setEmail] = useState('');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isStoreLocatorOpen, setIsStoreLocatorOpen] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    shop: false,
    about: false,
    help: false,
  });

  const toggleSection = (section: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    if (email.trim()) {
      setIsSubscribed(true);
      setEmail('');
    }
  };

  // Offline stores list representing YOX retail presence
  const offlineStores = [
    {
      city: "Mumbai (Flagship Experience Store)",
      mall: "YOX Fashion House, BKC",
      address: config.storeAddress || "Plot C-59, G Block, Bandra Kurla Complex, Bandra East, Mumbai, Maharashtra 400051",
      phone: config.supportPhone || "+91 98765 43210",
      hours: "10:30 AM – 9:30 PM (All 7 Days)",
    },
    {
      city: "Bengaluru",
      mall: "Indiranagar 100ft Road",
      address: "No. 742, 100 Feet Rd, HAL 2nd Stage, Indiranagar, Bengaluru, Karnataka 560038",
      phone: "+91 80 4123 9870",
      hours: "11:00 AM – 10:00 PM (All 7 Days)",
    },
    {
      city: "Delhi NCR",
      mall: "Ambience Mall, Vasant Kunj",
      address: "Ground Floor, Ambience Mall, Nelson Mandela Marg, Vasant Kunj, New Delhi 110070",
      phone: "+91 11 4987 6543",
      hours: "11:00 AM – 10:00 PM (All 7 Days)",
    },
    {
      city: "Hyderabad",
      mall: "Jubilee Hills Road No. 36",
      address: "Road No. 36, CBI Colony, Jubilee Hills, Hyderabad, Telangana 500033",
      phone: "+91 40 2345 6789",
      hours: "10:30 AM – 9:30 PM (All 7 Days)",
    },
    {
      city: "Kochi",
      mall: "Lulu International Mall",
      address: "1st Floor, Lulu Mall, Edappally, Kochi, Kerala 682024",
      phone: "+91 484 272 8000",
      hours: "10:00 AM – 10:00 PM (All 7 Days)",
    },
  ];

  return (
    <footer className="w-full bg-[#F8F7F4] text-gray-600 border-t border-[#EAE6DF]">
      
      {/* 1. Value Proposition & Trust Strip */}
      <div className="border-b border-[#EAE6DF] bg-[#F8F7F4]">
        <div className="w-[95%] max-w-7xl mx-auto py-8 sm:py-10 grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">

          <div>
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700">100% Free Shipping</h4>
            <p className="text-[11px] sm:text-xs text-gray-400 mt-1 font-normal">
              Zero shipping charges on all orders nationwide
            </p>
          </div>

          <div>
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700">Easy Returns</h4>
            <p className="text-[11px] sm:text-xs text-gray-400 mt-1 font-normal">
              {config.returnWindowDays}-day hassle-free returns
            </p>
          </div>

          <div>
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700">100% Secure Checkout</h4>
            <p className="text-[11px] sm:text-xs text-gray-400 mt-1 font-normal">
              Encrypted & verified payments
            </p>
          </div>

          <div>
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700">Premium Quality</h4>
            <p className="text-[11px] sm:text-xs text-gray-400 mt-1 font-normal">
              Authentic contemporary fabrics
            </p>
          </div>

        </div>
      </div>

      {/* 2. Main Footer Grid: Brand, Shop, About, Help & Support, Newsletter */}
      <div className="w-[95%] max-w-7xl mx-auto py-12 sm:py-16">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-12 gap-10 lg:gap-8">

          {/* Col 1: Brand & Contact Info (3.5 cols on lg) */}
          <div className="lg:col-span-3 sm:col-span-2 md:col-span-3 flex flex-col gap-4">
            <Link href="/" className="inline-block w-fit focus:outline-none">
              <img
                src="/images/logo.png"
                alt="YOX Men's Fashion"
                className="h-12 sm:h-14 w-auto object-contain block opacity-90"
              />
            </Link>

            <p className="text-sm leading-relaxed text-gray-400 max-w-sm">
              {config.tagline || 'Elevating modern menswear with timeless tailoring, clean aesthetics, and unmatched everyday confidence.'}
            </p>

            {/* Direct Contact Touchpoints */}
            <div className="flex flex-col gap-2.5 text-sm text-gray-400 font-normal mt-1">
              {config.supportPhone && (
                <a href={`tel:${config.supportPhone}`} className="flex items-center gap-2.5 hover:text-gray-800 transition-colors w-fit">
                  <Phone size={15} className="text-gray-400 shrink-0" />
                  <span>{config.supportPhone}</span>
                </a>
              )}
              {config.supportEmail && (
                <a href={`mailto:${config.supportEmail}`} className="flex items-center gap-2.5 hover:text-gray-800 transition-colors w-fit">
                  <Mail size={15} className="text-gray-400 shrink-0" />
                  <span>{config.supportEmail}</span>
                </a>
              )}

              {config.storeAddress && (
                <div className="flex items-start gap-2.5 text-gray-400 text-xs max-w-xs leading-relaxed">
                  <MapPin size={15} className="text-gray-400 shrink-0 mt-0.5" />
                  <span>{config.storeAddress}</span>
                </div>
              )}
            </div>

            {/* Social Icons */}
            <div className="flex items-center gap-4 mt-2 text-gray-500">
              <a href="https://www.instagram.com/yox.menstore/" target="_blank" rel="noreferrer" aria-label="Instagram" className="hover:text-gray-800 transition-opacity hover:opacity-75">
                <FaInstagram size={18} />
              </a>
              <a href="https://www.facebook.com/yoxgentsshoppe/" target="_blank" rel="noreferrer" aria-label="Facebook" className="hover:text-gray-800 transition-opacity hover:opacity-75">
                <FaFacebook size={16} />
              </a>
            </div>
          </div>

          {/* Col 2: Shop Collections (2 cols on lg) */}
          <div className="lg:col-span-2">
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700 mb-4">
              Shop
            </h4>
            <ul className="flex flex-col gap-2.5 text-sm text-gray-400 font-normal">
              <li><Link href="/shop" className="hover:text-gray-800 transition-colors">All Products</Link></li>
              <li><Link href={`/shop?sort=${encodeURIComponent('Newest Arrivals')}`} className="hover:text-gray-800 transition-colors">New Arrivals</Link></li>
              <li><Link href={`/shop?sort=${encodeURIComponent('Best Selling')}`} className="hover:text-gray-800 transition-colors">Best Sellers</Link></li>
              <li><Link href="/shop?category=shirts" className="hover:text-gray-800 transition-colors">Shirts & Overshirts</Link></li>
              <li><Link href="/shop?category=t-shirt" className="hover:text-gray-800 transition-colors">T-Shirts & Polos</Link></li>
              <li><Link href="/shop?category=jacket" className="hover:text-gray-800 transition-colors">Jackets & Outerwear</Link></li>
              <li><Link href="/shop?category=pants" className="hover:text-gray-800 transition-colors">Pants & Trousers</Link></li>
            </ul>
          </div>

          {/* Col 3: About Column (2 cols on lg - Exact from reference) */}
          <div className="lg:col-span-2">
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700 mb-4">
              About
            </h4>
            <ul className="flex flex-col gap-2.5 text-sm text-gray-400 font-normal">
              <li>
                <Link href="/about" className="hover:text-gray-800 transition-colors">
                  About us
                </Link>
              </li>
              <li>
                <a
                  href={`mailto:${config.supportEmail || 'support@yox.com'}`}
                  className="hover:text-gray-800 transition-colors"
                >
                  Write to us
                </a>
              </li>
              <li>
                <Link href="/about#stores" className="hover:text-gray-800 transition-colors">
                  Take a Tour
                </Link>
              </li>
              <li>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setIsStoreLocatorOpen(true)}
                  className="text-left text-gray-600 hover:text-gray-900 font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Store Locator</span>
                  <span className="text-[9px] bg-gray-700 text-white px-1.5 py-0.5 rounded-none font-bold uppercase tracking-wider">
                    Stores
                  </span>
                </button>
              </li>
            </ul>
          </div>

          {/* Col 4: Help & Support Column (2 cols on lg - Exact from reference) */}
          <div className="lg:col-span-2">
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700 mb-4">
              Help
            </h4>
            <ul className="flex flex-col gap-2.5 text-sm text-gray-400 font-normal">
              <li>
                <a
                  href={`tel:${config.supportPhone || '1800-123-1444'}`}
                  className="hover:text-gray-800 transition-colors"
                >
                  Contact us
                </a>
              </li>
              <li>
                <a href={helpHref('shipping')} onClick={openHelpBranch('shipping')} className="hover:text-gray-800 transition-colors">
                  Shipping
                </a>
              </li>
              <li>
                <a href={helpHref('cancellation')} onClick={openHelpBranch('cancellation')} className="hover:text-gray-800 transition-colors">
                  Cancellation
                </a>
              </li>
              <li>
                <a href={helpHref('returns')} onClick={openHelpBranch('returns')} className="hover:text-gray-800 transition-colors">
                  Returns & Exchange
                </a>
              </li>
              <li>
                <a href={helpHref()} onClick={openHelpBranch()} className="hover:text-gray-800 transition-colors">
                  FAQ & Help Centre
                </a>
              </li>
              <li>
                <a href={helpHref('orders')} onClick={openHelpBranch('orders')} className="hover:text-gray-800 transition-colors">
                  Track Your Order
                </a>
              </li>
              <li>
                <a href={helpHref('terms')} onClick={openHelpBranch('terms')} className="hover:text-gray-800 transition-colors">
                  Terms & Conditions
                </a>
              </li>
              <li>
                <a href={helpHref('privacy')} onClick={openHelpBranch('privacy')} className="hover:text-gray-800 transition-colors">
                  Privacy Policy
                </a>
              </li>
            </ul>
          </div>

          {/* Col 5: Quick Order Tracker & Customer Guarantees */}
          <div className="lg:col-span-3 sm:col-span-2 md:col-span-3 flex flex-col gap-3.5">
            <h4 className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-gray-700">
              Track Your Order
            </h4>
            <p className="text-sm text-gray-400 leading-relaxed">
              Have an active order? Enter your Order ID or tracking code to check real-time courier milestones.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const input = form.elements.namedItem('trackingCode') as HTMLInputElement;
                const val = (input?.value || '').trim().replace(/^#+/, '').replace(/\s+/g, '');
                const targetUrl = val ? `/track-order?q=${encodeURIComponent(val)}` : '/track-order';
                if (!isAuthenticated) {
                  window.location.href = `/login?callbackUrl=${encodeURIComponent(targetUrl)}`;
                } else {
                  window.location.href = targetUrl;
                }
              }}
              className="flex flex-col sm:flex-row gap-2 mt-1"
            >
              <input
                type="text"
                name="trackingCode"
                placeholder="Order ID / AWB Code"
                className="flex-1 bg-white border border-[#EAE6DF] rounded-none px-4 py-2.5 h-11 text-base md:text-sm text-gray-700 placeholder-gray-400 outline-none focus:border-gray-700 transition-colors"
              />
              <button
                type="submit"
                className="bg-gray-900 text-white hover:bg-black transition-colors text-xs sm:text-sm font-bold uppercase tracking-wider px-5 h-11 rounded-none whitespace-nowrap cursor-pointer shadow-xs"
              >
                Track
              </button>
            </form>

            <div className="flex flex-col gap-1.5 pt-1 text-xs text-gray-400">
              <span className="flex items-center gap-1.5">
                <Check size={13} className="text-emerald-600 shrink-0" />
                100% Free Shipping on All Orders
              </span>
              <span className="flex items-center gap-1.5">
                <Check size={13} className="text-emerald-600 shrink-0" />
                7-Day Easy Doorstep Exchanges
              </span>
              <span className="flex items-center gap-1.5">
                <Check size={13} className="text-emerald-600 shrink-0" />
                Automated Express Courier Dispatch
              </span>
            </div>
          </div>

        </div>
      </div>

      {/* 3. Reference Contact Action Strip (Talk to us, Helpcentre, Write to us, Socials) */}
      <div className="border-t border-[#EAE6DF] bg-[#F8F7F4]">
        <div className="w-[95%] max-w-7xl mx-auto py-6 sm:py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">

          {/* Action Pills */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-6 sm:gap-8 lg:gap-12">

            {/* Talk to us */}
            <div className="flex flex-col">
                <span className="text-xs text-gray-400 font-normal">Talk to us</span>
                <a
                  href={`tel:${config.supportPhone || '1800-123-1444'}`}
                  className="text-sm sm:text-[15px] font-medium text-gray-700 hover:text-gray-900 transition-colors"
                >
                  {config.supportPhone || '1800-123-1444'}
                </a>
            </div>

            {/* Helpcentre */}
            <div className="flex flex-col">
                <span className="text-xs text-gray-400 font-normal">Helpcentre</span>
                <Link
                  href="/help-centre"
                  className="text-sm sm:text-[15px] font-medium text-gray-700 hover:text-gray-900 transition-colors"
                >
                  help.yoxfashion.in
                </Link>
            </div>

            {/* Write to us */}
            <div className="flex flex-col">
                <span className="text-xs text-gray-400 font-normal">Write to us</span>
                <a
                  href={`mailto:${config.supportEmail || 'help@yoxfashion.in'}`}
                  className="text-sm sm:text-[15px] font-medium text-gray-700 hover:text-gray-900 transition-colors"
                >
                  {config.supportEmail || 'help@yoxfashion.in'}
                </a>
            </div>

          </div>

        </div>
      </div>

      {/* 4. Bottom Bar: Copyright, Reqoir Technologies Credit, and Payment Badges */}
      <div className="border-t border-[#EAE6DF] bg-[#F1EFEA]">
        <div className="w-[95%] max-w-7xl mx-auto py-6 pb-24 lg:pb-6 flex flex-col md:flex-row items-center justify-between gap-4 text-xs sm:text-sm text-gray-500">

          {/* Copyright and Reqoir Technologies credit */}
          <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-3 text-center sm:text-left flex-wrap">
            <span suppressHydrationWarning>© {new Date().getFullYear()} YOX Men&apos;s Fashion. All rights reserved.</span>
            <span className="hidden sm:inline text-gray-300">|</span>
            <a href={helpHref('terms')} onClick={openHelpBranch('terms')} className="hover:text-black hover:underline transition-colors">
              Terms & Conditions
            </a>
            <span className="hidden sm:inline text-gray-300">|</span>
            <a href={helpHref('privacy')} onClick={openHelpBranch('privacy')} className="hover:text-black hover:underline transition-colors">
              Privacy Policy
            </a>
            <span className="hidden sm:inline text-gray-300">|</span>
            <span className="inline-flex items-center gap-1">
              <span>Made with</span>
              <Heart size={13} className="fill-red-500 text-red-500 shrink-0" aria-hidden="true" />
              <span>by</span>
              <a
                href="https://reqoir.com"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-gray-600 hover:text-black hover:underline transition-colors"
              >
                Reqoir Technologies
              </a>
            </span>
          </div>

          {/* Payment Badges */}
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">Secured Payments</span>
            <div className="flex items-center gap-2.5 text-2xl text-gray-400">
              <FaCcVisa title="Visa" className="hover:text-[#1A1F71] transition-colors" />
              <FaCcMastercard title="Mastercard" className="hover:text-[#EB001B] transition-colors" />
              <FaCcAmex title="American Express" className="hover:text-[#2E77BC] transition-colors" />
              <FaCcPaypal title="PayPal" className="hover:text-[#003087] transition-colors" />
              <FaCcDiscover title="Discover" className="hover:text-[#FF6000] transition-colors" />
              <FaCcDinersClub title="Diners Club" className="hover:text-[#0079BE] transition-colors" />
            </div>
          </div>

        </div>
      </div>

      {/* Store Locator Modal */}
      {isStoreLocatorOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-none max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">

            {/* Modal Header */}
            <div className="p-5 border-b border-gray-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <MapPin className="text-black" size={22} />
                <div>
                  <h3 className="font-bold text-base text-gray-900">YOX Retail Stores</h3>
                  <p className="text-xs text-gray-500">Visit our official retail stores and experience centers across India</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsStoreLocatorOpen(false)}
                className="p-1.5 text-gray-400 hover:text-black rounded-none hover:bg-gray-100 transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X size={20} />
              </button>
            </div>

            {/* Stores List */}
            <div className="p-5 overflow-y-auto space-y-4 divide-y divide-gray-100">
              {offlineStores.map((store, idx) => (
                <div key={idx} className={idx > 0 ? "pt-4" : ""}>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-black bg-gray-100 px-2 py-0.5 rounded-none">
                        {store.city}
                      </span>
                      <h4 className="font-bold text-sm text-gray-900 mt-1">{store.mall}</h4>
                      <p className="text-xs text-gray-600 mt-1 leading-relaxed">{store.address}</p>
                      <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500 mt-2 font-medium">
                        <span className="flex items-center gap-1.5">
                          <Phone size={13} className="text-gray-400" />
                          {store.phone}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Clock size={13} className="text-gray-400" />
                          {store.hours}
                        </span>
                      </div>
                    </div>

                    <a
                      href={`https://maps.google.com/?q=${encodeURIComponent(`${store.mall} ${store.address}`)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 bg-black text-white text-xs font-semibold rounded-none hover:bg-gray-800 transition-colors flex items-center gap-1 shrink-0"
                    >
                      <Navigation size={12} />
                      Directions
                    </a>
                  </div>
                </div>
              ))}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-gray-50 border-t border-gray-100 text-center text-xs text-gray-500">
              More store openings coming soon across major shopping destinations in India.
            </div>

          </div>
        </div>
      )}

    </footer>
  );
}
