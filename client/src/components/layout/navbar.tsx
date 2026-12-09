"use client";

import React, { useState, useRef, useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useFavouritesStore } from '@/store/useFavouritesStore';
import { matchesProductSearch } from '@/lib/search';
import { Heart, Search, X, ArrowRight, LogOut, User, Package, MapPin, Settings } from 'lucide-react';
import { IoPersonOutline } from "react-icons/io5";
import { BsHandbag } from "react-icons/bs";
import { useProductFilters } from '@/hooks/useProductFilters';
import { useAuthStore } from '@/store/useAuthStore';
import { useAuthModalStore } from '@/store/useAuthModalStore';
import { useCartStore } from '@/store/useCartStore';
import { authApi } from '@/api/auth';
import { Sheet, SheetContent, SheetTrigger, SheetClose, SheetHeader, SheetTitle } from '@/components/ui/sheet';

const SEARCH_VARIABLES = ["FORMAL SHIRTS", "POLO SHIRTS", "BLACK SHIRTS"];

export function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { searchQuery, setSearchQuery, allProducts } = useProductFilters();
  const user = useAuthStore((state) => state.user);
  const logoutUserStore = useAuthStore((state) => state.logoutUser);
  const cartCount = useCartStore((state) => state.getItemCount());
  const favouritesCount = useFavouritesStore((state) => state.items.length);
  // SSR-safe "mounted" flag: must read false on the server and during the first
  // client render (to match SSR markup), then true after. useSyncExternalStore's
  // getServerSnapshot/getSnapshot split gives this for free, with no state update
  // inside an effect (and so no risk of a visible one-render flash on hydration).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const [inputValue, setInputValue] = useState(searchQuery);
  const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery);
  if (searchQuery !== prevSearchQuery) {
    setPrevSearchQuery(searchQuery);
    setInputValue(searchQuery);
  }
  const [isFocused, setIsFocused] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false);
  const [isMobileProfileOpen, setIsMobileProfileOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const userDropdownRef = useRef<HTMLDivElement>(null);

  // Typing animation for search placeholder
  const [variableText, setVariableText] = useState("");
  const [variableIndex, setVariableIndex] = useState(0);
  const [isTyping, setIsTyping] = useState(true);
  const [charIndex, setCharIndex] = useState(0);

  useEffect(() => {
    let typingTimeout: NodeJS.Timeout;

    if (isTyping) {
      if (charIndex < SEARCH_VARIABLES[variableIndex].length) {
        typingTimeout = setTimeout(() => {
          setVariableText((prev) => prev + SEARCH_VARIABLES[variableIndex][charIndex]);
          setCharIndex(charIndex + 1);
        }, 80); // typing speed
      } else {
        typingTimeout = setTimeout(() => {
          setIsTyping(false);
        }, 2000); // pause at end
      }
    } else {
      if (charIndex > 0) {
        typingTimeout = setTimeout(() => {
          setVariableText((prev) => prev.slice(0, -1));
          setCharIndex(charIndex - 1);
        }, 40); // backspace speed
      } else {
        typingTimeout = setTimeout(() => {
          setIsTyping(true);
          setVariableIndex((prev) => (prev + 1) % SEARCH_VARIABLES.length);
        }, 0);
      }
    }

    return () => clearTimeout(typingTimeout);
  }, [charIndex, isTyping, variableIndex]);

  useEffect(() => {
    if (user) {
      useCartStore.getState().syncWithServer();
      useFavouritesStore.getState().fetchWishlist();
    }
  }, [user]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsFocused(false);
      }
      if (userDropdownRef.current && !userDropdownRef.current.contains(event.target as Node)) {
        setIsUserDropdownOpen(false);
      }
    };
    const handleOpenSearchEvent = () => {
      setIsMobileSearchOpen(true);
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('open-mobile-search', handleOpenSearchEvent);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('open-mobile-search', handleOpenSearchEvent);
    };
  }, []);

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      logoutUserStore();
      setIsUserDropdownOpen(false);
      router.push('/');
    }
  };

  const suggestions = React.useMemo(() => {
    if (!inputValue.trim()) return [];
    return (allProducts || [])
      .filter((p) => matchesProductSearch(p, inputValue))
      .slice(0, 6);
  }, [inputValue, allProducts]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) {
      if (pathname === '/shop' && searchQuery) {
        setSearchQuery('');
      }
      setIsFocused(false);
      return;
    }
    setIsFocused(false);
    setIsMobileSearchOpen(false);
    setSearchQuery(trimmed);
  };

  const handleSelectSuggestion = (href: string | undefined, fallbackId?: string | number) => {
    setIsFocused(false);
    setIsMobileSearchOpen(false);
    const target =
      href && href.startsWith('/product/')
        ? href
        : fallbackId && String(fallbackId).trim()
        ? `/product/${encodeURIComponent(String(fallbackId).trim())}`
        : null;
    if (target) {
      router.push(target);
    }
  };

  const handleSelectPopularTerm = (term: string) => {
    setInputValue(term);
    setSearchQuery(term);
    setIsFocused(false);
    setIsMobileSearchOpen(false);
  };

  const handleClearSearch = (keepMobileOpen = false) => {
    setInputValue('');
    setIsFocused(false);
    if (!keepMobileOpen) {
      setIsMobileSearchOpen(false);
    }
    if (pathname === '/shop' && searchQuery) {
      setSearchQuery('');
    }
  };

  return (
    <nav suppressHydrationWarning className={`w-full bg-white relative ${pathname !== '/' ? 'shadow-sm border-b border-gray-200' : 'border-b border-gray-200'}`}>
      <div className="w-full px-4 lg:px-0 lg:w-[95%] mx-auto h-18 flex items-center justify-between">

        {/* Left Side: Hamburger Menu on Mobile, Empty Flex-1 on Desktop */}
        <div className="flex-1 flex items-center justify-start">
          <Sheet>
            <SheetTrigger
              suppressHydrationWarning
              className="lg:hidden flex items-center justify-center w-10 h-10 -ml-2 text-black hover:opacity-75 active:scale-95 transition-all cursor-pointer group"
              aria-label="Open mobile navigation menu"
            >
              <div className="flex flex-col justify-center items-start gap-[5px] w-6 h-5">
                <span className="w-[22px] h-[2px] bg-black rounded-full transition-all duration-200 group-hover:w-[24px]"></span>
                <span className="w-[15px] h-[2px] bg-black rounded-full transition-all duration-200 group-hover:w-[20px]"></span>
                <span className="w-[19px] h-[2px] bg-black rounded-full transition-all duration-200 group-hover:w-[24px]"></span>
              </div>
            </SheetTrigger>
            <SheetContent side="left" showCloseButton={false} className="w-[300px] sm:w-[340px] p-0 bg-white border-r border-gray-200">
              <SheetHeader className="p-5 border-b border-gray-100 flex flex-row items-center justify-between">
                <SheetTitle className="sr-only">Mobile Navigation Menu</SheetTitle>
                <Link href="/" className="h-9 relative overflow-hidden block">
                  <img src="/images/logo.png" alt="YOX Men's Fashion" className="h-full w-auto object-contain" />
                </Link>
                <SheetClose
                  aria-label="Close mobile navigation menu"
                  className="flex items-center justify-center w-8 h-8 -mr-1 text-gray-600 hover:text-black hover:bg-gray-100 rounded-sm transition-colors cursor-pointer"
                >
                  <X size={20} strokeWidth={1.8} />
                </SheetClose>
              </SheetHeader>

              <div className="flex flex-col py-3 overflow-y-auto">
                <div className="px-5 py-2">
                  <div className="space-y-1">
                    <SheetClose nativeButton={false} render={<Link href="/" className="block py-2 text-sm font-semibold text-gray-800 hover:text-black" />}>
                      Home
                    </SheetClose>
                    <SheetClose nativeButton={false} render={<Link href="/shop" className="block py-2 text-sm font-semibold text-gray-800 hover:text-black" />}>
                      Shop All
                    </SheetClose>
                    <SheetClose nativeButton={false} render={<Link href="/offers" className="block py-2 text-sm font-semibold text-gray-800 hover:text-black" />}>
                      Exclusive Offers & Drops
                    </SheetClose>
                  </div>
                </div>

                <div className="border-t border-gray-100 my-2 pt-3 px-5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">Categories</p>
                  <div className="space-y-1">
                    {['T-SHIRT', 'JACKET', 'ACCESSORIES', 'PANTS', 'SHIRTS'].map((cat) => (
                      <SheetClose
                        key={cat}
                        nativeButton={false}
                        render={
                          <Link
                            href={`/shop?category=${cat.toLowerCase()}`}
                            className="block py-1.5 text-xs font-medium text-gray-600 hover:text-black uppercase tracking-wider"
                          />
                        }
                      >
                        {cat}
                      </SheetClose>
                    ))}
                  </div>
                </div>

                <div className="border-t border-gray-100 my-2 pt-3 px-5">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">My Account & Bag</p>
                  <div className="space-y-2">
                    {mounted && user ? (
                      <SheetClose nativeButton={false} render={<Link href="/profile/personal-info" className="flex items-center justify-between py-1.5 text-xs font-semibold text-gray-800 hover:text-black" />}>
                        <span className="flex items-center gap-2">
                          <User size={18} />
                          My Profile
                        </span>
                      </SheetClose>
                    ) : (
                      <SheetClose
                        render={
                          <button
                            type="button"
                            onClick={() => useAuthModalStore.getState().openModal('login')}
                            className="w-full flex items-center justify-between py-1.5 text-xs font-semibold text-gray-800 hover:text-black cursor-pointer text-left"
                          />
                        }
                      >
                        <span className="flex items-center gap-2">
                          <User size={18} />
                          My Profile
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                          Log In
                        </span>
                      </SheetClose>
                    )}

                    <SheetClose nativeButton={false} render={<Link href="/cart" className="flex items-center justify-between py-1.5 text-xs font-semibold text-gray-800 hover:text-black" />}>
                      <span className="flex items-center gap-2">
                        <BsHandbag size={18} />
                        My Shopping Bag
                      </span>
                      {mounted && cartCount > 0 && (
                        <span className="bg-black text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                          {cartCount}
                        </span>
                      )}
                    </SheetClose>

                    <SheetClose nativeButton={false} render={<Link href="/profile/favourites" className="flex items-center justify-between py-1.5 text-xs font-semibold text-gray-800 hover:text-black" />}>
                      <span className="flex items-center gap-2">
                        <Heart size={18} />
                        My Wishlist
                      </span>
                      {mounted && favouritesCount > 0 && (
                        <span className="bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                          {favouritesCount}
                        </span>
                      )}
                    </SheetClose>
                  </div>
                </div>
              </div>
            </SheetContent>
          </Sheet>
        </div>

        {/* Center: Logo (Centered on Mobile & Desktop) */}
        <div className="flex justify-center items-center flex-1">
          <Link href="/" className="flex-shrink-0 h-14 md:h-16 lg:h-18 relative overflow-hidden flex items-center justify-center">
            <img
              src="/images/logo.png"
              alt="YOX Men's Fashion"
              className="h-full w-auto object-contain"
            />
          </Link>
        </div>

        {/* Right Side: Search & Profile (Mobile & Desktop), Wishlist & Cart (Desktop Only) */}
        <div className="flex items-center justify-end gap-3.5 sm:gap-4 lg:gap-5 flex-1">

          {/* Desktop Search Bar */}
          <div className="hidden md:block relative w-full max-w-[280px]" ref={containerRef}>
            <form suppressHydrationWarning onSubmit={handleSearchSubmit} className="flex items-center bg-white border border-gray-300 rounded-none px-3 h-10 shadow-xs transition-all">
              <input
                suppressHydrationWarning
                type="text"
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (!isFocused) setIsFocused(true);
                }}
                onFocus={() => setIsFocused(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setIsFocused(false);
                    e.currentTarget.blur();
                  }
                }}
                placeholder={isFocused ? "" : `Search '${variableText}'`}
                className="bg-transparent border-none outline-none w-full text-xs font-medium text-gray-800 placeholder-gray-500"
              />
              {inputValue ? (
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => handleClearSearch(false)}
                  className="text-gray-400 hover:text-black p-1"
                >
                  <X size={16} />
                </button>
              ) : (
                <button suppressHydrationWarning type="submit" className="text-black ml-1">
                  <Search size={18} strokeWidth={2} />
                </button>
              )}
            </form>

            {/* Live Autocomplete Dropdown */}
            {isFocused && inputValue.trim().length > 0 && (
              <div className="absolute top-11 left-0 right-0 bg-white border border-gray-200 rounded-b-md shadow-xl py-2 z-50 animate-in fade-in-50 duration-150">
                <div className="px-4 py-1.5 text-[11px] font-bold text-gray-400 uppercase tracking-wider">
                  Suggestions ({suggestions.length})
                </div>
                {suggestions.length > 0 ? (
                  <div>
                    {suggestions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSuggestion(item.href, item.id)}
                        className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-gray-50 text-left transition-colors"
                      >
                        <img
                          src={item.image}
                          alt={item.name}
                          className="w-9 h-11 object-cover rounded bg-gray-100 flex-shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-gray-800 truncate">{item.name}</p>
                          <p className="text-[11px] text-gray-500">
                            {item.brand ? `${item.brand} • ` : ''}{item.category}{item.currentColor ? ` • ${item.currentColor}` : ''} • ₹{item.price}
                          </p>
                        </div>
                        <ArrowRight size={14} className="text-gray-400" />
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => handleSearchSubmit()}
                      className="w-full px-4 py-2.5 bg-gray-50 border-t border-gray-100 text-xs font-bold text-black flex items-center justify-between hover:bg-gray-100 transition-colors"
                    >
                      <span>View all results for &quot;{inputValue}&quot;</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="px-4 py-4 text-center text-xs text-gray-500">
                    No products matching &quot;{inputValue}&quot;
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Mobile Right Controls: Search & Cart */}
          <div className="flex md:hidden items-center gap-2.5">
            <button
              suppressHydrationWarning
              onClick={() => setIsMobileSearchOpen(true)}
              className="flex items-center text-black hover:opacity-70 transition-opacity p-1 cursor-pointer"
              aria-label="Search products"
            >
              <Search size={21} />
            </button>

            <Link
              href="/cart"
              className="flex items-center relative text-black hover:opacity-70 transition-opacity p-1"
              aria-label="Shopping Cart"
            >
              <div className="relative">
                <BsHandbag size={21} />
                <span
                  suppressHydrationWarning
                  className="absolute -top-1.5 -right-2 bg-black text-white text-[9px] font-bold h-4 px-1 min-w-[16px] rounded-full flex items-center justify-center"
                >
                  {mounted ? cartCount : 0}
                </span>
              </div>
            </Link>
          </div>

          {/* Wishlist Icon (Desktop Only - Hidden on Mobile) */}
          <Link
            href="/profile/favourites"
            className="hidden lg:flex items-center justify-center p-1.5 text-black hover:opacity-70 transition-opacity relative cursor-pointer"
            title="Wishlist"
          >
            <div className="relative flex items-center justify-center">
              <Heart size={21} strokeWidth={1.8} />
              {mounted && favouritesCount > 0 && (
                <span
                  suppressHydrationWarning
                  className="absolute -top-1.5 -right-2 bg-red-500 text-white text-[9px] font-bold h-4 px-1 min-w-[16px] rounded-full flex items-center justify-center shadow-xs"
                >
                  {favouritesCount}
                </span>
              )}
            </div>
          </Link>

          {/* Cart Icon (Desktop Only - Hidden on Mobile) */}
          <Link
            href="/cart"
            className="hidden lg:flex items-center justify-center p-1.5 text-black hover:opacity-70 transition-opacity relative cursor-pointer"
            title="Shopping Cart"
          >
            <div className="relative flex items-center justify-center">
              <BsHandbag size={21} />
              {mounted && cartCount > 0 && (
                <span
                  suppressHydrationWarning
                  className="absolute -top-1.5 -right-2 bg-red-500 text-white text-[9px] font-bold h-4 px-1 min-w-[16px] rounded-full flex items-center justify-center shadow-xs"
                >
                  {cartCount}
                </span>
              )}
            </div>
          </Link>

          {/* User Icon & Account Dropdown (Desktop Only) */}
          <div className="hidden md:flex items-center relative" ref={userDropdownRef}>
            {!mounted ? (
              <div className="w-8 h-8" />
            ) : user ? (
              <button
                suppressHydrationWarning
                onClick={() => {
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    setIsMobileProfileOpen(true);
                  } else {
                    setIsUserDropdownOpen((prev) => !prev);
                  }
                }}
                className="flex items-center text-black hover:opacity-70 transition-opacity p-1 cursor-pointer focus:outline-none"
                aria-expanded={isUserDropdownOpen}
                aria-label="User account menu"
                title={user.fullName || "My Account"}
              >
                <IoPersonOutline size={22} />
              </button>
            ) : (
              <button
                suppressHydrationWarning
                onClick={() => useAuthModalStore.getState().openModal('login')}
                className="flex items-center justify-center gap-1.5 bg-black hover:bg-neutral-800 text-white px-3.5 sm:px-4 py-2 text-[11px] sm:text-xs font-bold uppercase tracking-wider rounded-xs transition-all duration-150 cursor-pointer shadow-xs active:scale-[0.98]"
              >
                <IoPersonOutline size={15} strokeWidth={2.2} className="shrink-0" />
                <span>LOGIN</span>
              </button>
            )}

            {/* User Dropdown Menu */}
            {mounted && isUserDropdownOpen && user && (
              <div className="absolute right-0 top-11 w-72 bg-white border border-gray-200 rounded-sm shadow-xl z-50 animate-in fade-in-50 duration-150">
                {/* Profile Info */}
                <div className="flex flex-col items-center justify-center py-6 border-b border-gray-100">
                  <div className="w-14 h-14 rounded-full bg-black text-white text-xl font-bold flex items-center justify-center mb-3">
                    {user.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
                  </div>
                  <h2 className="text-base font-bold text-gray-900">{user.fullName || 'User'}</h2>
                  <p className="text-xs text-gray-500 mt-1">{user.email}</p>
                </div>

                {/* Links */}
                <div className="flex flex-col divide-y divide-gray-100">
                  <Link href="/profile/personal-info" onClick={() => setIsUserDropdownOpen(false)} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group">
                    <div className="flex items-center gap-3">
                      <User className="w-4 h-4 text-gray-400 group-hover:text-gray-800 transition-colors" />
                      <span className="text-sm font-medium text-gray-800">My Profile</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 transition-colors" />
                  </Link>
                  <Link href="/profile/orders" onClick={() => setIsUserDropdownOpen(false)} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group">
                    <div className="flex items-center gap-3">
                      <Package className="w-4 h-4 text-gray-400 group-hover:text-gray-800 transition-colors" />
                      <span className="text-sm font-medium text-gray-800">My Orders</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 transition-colors" />
                  </Link>
                  <Link href="/profile/addresses" onClick={() => setIsUserDropdownOpen(false)} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group">
                    <div className="flex items-center gap-3">
                      <MapPin className="w-4 h-4 text-gray-400 group-hover:text-gray-800 transition-colors" />
                      <span className="text-sm font-medium text-gray-800">Saved Addresses</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 transition-colors" />
                  </Link>
                  <Link href="/profile/favourites" onClick={() => setIsUserDropdownOpen(false)} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group">
                    <div className="flex items-center gap-3">
                      <Heart className="w-4 h-4 text-gray-400 group-hover:text-gray-800 transition-colors" />
                      <span className="text-sm font-medium text-gray-800">My Wishlist</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 transition-colors" />
                  </Link>
                  <Link href="/profile/settings" onClick={() => setIsUserDropdownOpen(false)} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group">
                    <div className="flex items-center gap-3">
                      <Settings className="w-4 h-4 text-gray-400 group-hover:text-gray-800 transition-colors" />
                      <span className="text-sm font-medium text-gray-800">Account Settings</span>
                    </div>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-gray-700 transition-colors" />
                  </Link>
                  <button onClick={handleLogout} className="flex items-center justify-between p-4 bg-white hover:bg-gray-50 transition-colors group w-full text-left">
                    <div className="flex items-center gap-3">
                      <LogOut className="w-4 h-4 text-gray-400 group-hover:text-red-600 transition-colors" />
                      <span className="text-sm font-medium text-gray-800 group-hover:text-red-600 transition-colors">Sign Out</span>
                    </div>
                  </button>
                </div>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* Mobile Search Modal */}
      <Sheet open={isMobileSearchOpen} onOpenChange={setIsMobileSearchOpen}>
        <SheetContent
          side="top"
          showCloseButton={false}
          className="inset-0 h-full w-full max-w-none border-0 bg-white p-4 flex flex-col data-starting-style:translate-y-0 data-ending-style:translate-y-0"
        >
          <div className="flex items-center gap-2 border-b pb-3">
            <form suppressHydrationWarning onSubmit={handleSearchSubmit} className="flex-1 flex items-center bg-white border border-black rounded-none px-3 h-10">
              <Search size={18} className="text-gray-500 mr-2" />
              <input
                suppressHydrationWarning
                type="text"
                autoFocus
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Search..."
                className="bg-transparent border-none outline-none w-full text-base md:text-sm text-gray-900"
              />
              {inputValue && (
                <button suppressHydrationWarning type="button" onClick={() => handleClearSearch(true)} className="p-1 text-gray-400">
                  <X size={18} />
                </button>
              )}
            </form>
            <button
              suppressHydrationWarning
              onClick={() => setIsMobileSearchOpen(false)}
              className="text-xs font-bold text-gray-700 px-2 py-2"
            >
              Cancel
            </button>
          </div>

          <div className="flex-1 overflow-y-auto pt-3">
            {suggestions.length > 0 ? (
              <div className="space-y-1">
                <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2">Suggestions</p>
                {suggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSuggestion(item.href, item.id)}
                    className="w-full py-2.5 flex items-center gap-3 border-b border-gray-50 text-left"
                  >
                    <img src={item.image} alt={item.name} className="w-10 h-12 object-cover rounded bg-gray-100" />
                    <div className="flex-1">
                      <p className="text-xs font-semibold text-gray-900">{item.name}</p>
                      <p className="text-[11px] text-gray-500">
                        {item.brand ? `${item.brand} • ` : ''}{item.category}{item.currentColor ? ` • ${item.currentColor}` : ''} • ₹{item.price}
                      </p>
                    </div>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleSearchSubmit()}
                  className="w-full mt-2 px-3 py-2.5 bg-gray-50 border border-gray-200 text-xs font-bold text-black flex items-center justify-between hover:bg-gray-100 transition-colors"
                >
                  <span>View all results for &quot;{inputValue}&quot;</span>
                  <ArrowRight size={14} />
                </button>
              </div>
            ) : inputValue.trim() ? (
              <p className="text-xs text-gray-500 text-center pt-8">No products matching &quot;{inputValue}&quot;</p>
            ) : (
              <div className="pt-4">
                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Popular Searches</p>
                <div className="flex flex-wrap gap-2">
                  {['Polo T-shirt', 'Oversized Tee', 'Cargo Pants', 'Linen Shirt'].map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => handleSelectPopularTerm(term)}
                      className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-xs text-gray-800 rounded-full transition-colors"
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Full Screen Mobile Profile Dropdown Modal */}
      {mounted && isMobileProfileOpen && user && (
        <div className="md:hidden fixed inset-0 z-50 bg-white flex flex-col animate-in slide-in-from-top duration-200 overflow-y-auto">
          {/* Header with Close Button */}
          <div className="flex justify-end p-4">
            <button
              onClick={() => setIsMobileProfileOpen(false)}
              className="p-2 text-gray-500 hover:text-black rounded-full hover:bg-gray-100 transition-colors cursor-pointer"
              aria-label="Close profile menu"
            >
              <X size={22} />
            </button>
          </div>

          {/* Profile Info */}
          <div className="flex flex-col items-center justify-center pb-8 border-b border-gray-100 px-4">
            <div className="w-16 h-16 rounded-full bg-black text-white text-2xl font-bold flex items-center justify-center mb-4">
              {user.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
            </div>
            <h2 className="text-lg font-bold text-gray-900">{user.fullName || 'User'}</h2>
            <p className="text-sm text-gray-500 mt-1">{user.email}</p>
          </div>

          {/* Links */}
          <div className="flex-1 flex flex-col divide-y divide-gray-100">
            <Link href="/profile/personal-info" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <User className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">My Profile</span>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
            </Link>
            <Link href="/profile/orders" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <Package className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">My Orders</span>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
            </Link>
            <Link href="/profile/addresses" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <MapPin className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">Saved Addresses</span>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
            </Link>
            <Link href="/profile/favourites" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <Heart className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">My Wishlist</span>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
            </Link>
            <Link href="/cart" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <BsHandbag className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">My Cart</span>
              </div>
              <div className="flex items-center gap-3">
                {mounted && cartCount > 0 && (
                  <span className="bg-red-500 text-white text-xs font-bold px-2.5 py-0.5 rounded-full">
                    {cartCount}
                  </span>
                )}
                <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
              </div>
            </Link>
            <Link href="/profile/settings" onClick={() => setIsMobileProfileOpen(false)} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group">
              <div className="flex items-center gap-3.5">
                <Settings className="w-5 h-5 text-gray-400 group-hover:text-gray-800 transition-colors" />
                <span className="text-base font-medium text-gray-800">Account Settings</span>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-gray-700 transition-colors" />
            </Link>
            <button onClick={() => { setIsMobileProfileOpen(false); handleLogout(); }} className="flex items-center justify-between p-5 bg-white hover:bg-gray-50 transition-colors group w-full text-left">
              <div className="flex items-center gap-3.5">
                <LogOut className="w-5 h-5 text-gray-400 group-hover:text-red-600 transition-colors" />
                <span className="text-base font-medium text-gray-800 group-hover:text-red-600 transition-colors">Sign Out</span>
              </div>
            </button>
          </div>
        </div>
      )}
    </nav>
  );
}
