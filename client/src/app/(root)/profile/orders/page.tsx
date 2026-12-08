'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ordersApi, BackendOrder } from '@/lib/api/orders';
import { invoicesApi } from '@/lib/api/invoices';
import { returnsApi, BackendReturn } from '@/lib/api/returns';
import { Loader2, ShoppingBag, ArrowRight, ChevronRight, PackageCheck, Star, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/useAuthStore';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { InfiniteScrollStatus } from '@/components/ui/infinite-scroll-status';
import { resolveSafeImageUrl } from '@/lib/image-fallback';

export default function MyOrdersPage() {
  const { isAuthenticated } = useAuthStore();
  const [mounted, setMounted] = useState(false);
  const [orders, setOrders] = useState<BackendOrder[]>([]);
  const [userReturns, setUserReturns] = useState<BackendReturn[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);

  const fetchOrdersAndReturns = async () => {
    if (!isAuthenticated) return;
    try {
      setIsLoading(true);
      const [orderRes, returnRes] = await Promise.all([
        ordersApi.getMyOrders(1, 10),
        returnsApi.getMyReturns().catch(() => []),
      ]);
      setOrders(orderRes.orders);
      setTotalPages(orderRes.totalPages || 1);
      setTotalOrders(orderRes.total || orderRes.orders.length);
      setPage(1);
      setUserReturns(returnRes);
    } catch (error: any) {
      if (error?.response?.status === 401) {
        // Handled silently to prevent AxiosError console crash overlay
        return;
      }
      console.warn('Notice loading orders:', error?.message || error);
      toast.error(error?.response?.data?.message || 'Failed to fetch your orders.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    if (isAuthenticated) {
      fetchOrdersAndReturns();
    } else {
      setIsLoading(false);
    }
  }, [mounted, isAuthenticated]);

  const hasMore = page < totalPages;

  const handleLoadMore = async () => {
    if (!hasMore || isLoadingMore || isLoading || !isAuthenticated) return;
    try {
      setIsLoadingMore(true);
      const nextPage = page + 1;
      const orderRes = await ordersApi.getMyOrders(nextPage, 10);
      setOrders((prev) => [...prev, ...orderRes.orders]);
      setPage(nextPage);
      setTotalPages(orderRes.totalPages || 1);
    } catch (err: any) {
      if (err?.response?.status !== 401) {
        console.warn('Notice loading more orders:', err?.message || err);
      }
    } finally {
      setIsLoadingMore(false);
    }
  };

  const { sentinelRef } = useInfiniteScroll({
    hasMore,
    isLoading: isLoadingMore,
    onLoadMore: handleLoadMore,
    rootMargin: '250px',
  });

  // Helper for computing order receiving details & color coding
  const getOrderReceivingInfo = (order: BackendOrder) => {
    // Check if order has a return
    const orderReturn = userReturns.find((r) => r.orderId === order.id);

    if (order.orderStatus === 'CANCELLED') {
      if (order.paymentStatus === 'REFUNDED') {
        return {
          text: `Cancelled & Refunded`,
          subText: `Refund of ₹${order.totalAmount} completed to bank account`,
          colorClass: 'text-purple-700 font-medium',
          badgeBg: 'bg-purple-50 border-purple-200 text-purple-800',
        };
      }
      if (order.paymentStatus === 'REFUND_PROCESSING' || order.cancellationBankDetails) {
        return {
          text: `Cancelled (Refund Processing)`,
          subText: `Refund of ₹${order.totalAmount} will be credited within 2 business days`,
          colorClass: 'text-amber-700 font-medium',
          badgeBg: 'bg-amber-50 border-amber-200 text-amber-800',
        };
      }
      return {
        text: `Cancelled`,
        subText: order.cancelledReason ? `Reason: ${order.cancelledReason}` : `Order was cancelled`,
        colorClass: 'text-rose-600 font-medium',
        badgeBg: 'bg-rose-50 border-rose-200 text-rose-700',
      };
    }

    if (order.orderStatus === 'RETURNED' || (orderReturn && orderReturn.status === 'REFUNDED')) {
      return {
        text: `Returned & Refunded`,
        subText: `Refund of ₹${orderReturn?.refundAmount || order.totalAmount} completed`,
        colorClass: 'text-emerald-700 font-medium',
        badgeBg: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      };
    }

    if (orderReturn && orderReturn.status !== 'REFUNDED') {
      return {
        text: `Return Progress (${orderReturn.status.replace(/_/g, ' ')})`,
        subText: `Return requested for order item`,
        colorClass: 'text-amber-700 font-medium',
        badgeBg: 'bg-amber-50 border-amber-200 text-amber-800',
      };
    }

    if (order.orderStatus === 'DELIVERED') {
      const deliveredDate = new Date(order.deliveredAt || order.placedAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      return {
        text: `Delivered on ${deliveredDate}`,
        subText: `Package handed to recipient`,
        colorClass: 'text-emerald-600 font-medium',
        badgeBg: 'bg-emerald-50 border-emerald-200 text-emerald-700',
      };
    }

    // Default active / arriving orders: prioritize live Shiprocket estimate if present
    const estDateRaw = order.estimatedDeliveryDate;
    let formattedDate: string;
    if (estDateRaw) {
      const estDate = new Date(estDateRaw);
      formattedDate = !isNaN(estDate.getTime())
        ? estDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
        : new Date(new Date(order.placedAt).getTime() + 4 * 24 * 60 * 60 * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
    } else {
      const baseDate = new Date(order.placedAt);
      const estimatedDate = new Date(baseDate.getTime() + 4 * 24 * 60 * 60 * 1000);
      formattedDate = estimatedDate.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
      });
    }

    return {
      text: `Arriving ${formattedDate} between 7:00 AM - 10:00 PM`,
      subText: `Order #${order.orderNumber} • ${order.orderStatus.replace(/_/g, ' ')}`,
      colorClass: 'text-emerald-600 font-medium',
      badgeBg: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    };
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[400px] bg-white rounded-[2px] border border-gray-200 p-8 text-center">
        <Loader2 className="w-8 h-8 text-black animate-spin mb-3" />
        <p className="text-sm font-medium text-gray-500">Loading your order history...</p>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-6">
      <div className="flex items-center justify-between border-b border-gray-200 pb-4">
        <div>
          <h1 className="text-xl lg:text-2xl font-semibold text-gray-900 tracking-tight">My Orders</h1>
          <p className="text-xs text-gray-500 mt-1">Click on any order to view full tracking chart & receipt details</p>
        </div>
        <span className="text-xs font-medium bg-gray-100 text-gray-700 px-3 py-1.5 rounded-[2px]">
          {orders.length} {orders.length === 1 ? 'Order' : 'Orders'}
        </span>
      </div>

      {orders.length === 0 ? (
        <div className="bg-white rounded-[2px] border border-gray-200 p-12 text-center max-w-lg mx-auto my-8 shadow-xs">
          <div className="w-16 h-16 bg-gray-50 text-gray-400 rounded-full flex items-center justify-center mx-auto mb-4">
            <ShoppingBag size={32} />
          </div>
          <h3 className="text-lg font-semibold text-gray-900 mb-1">No Orders Found</h3>
          <p className="text-xs text-gray-500 mb-6 max-w-xs mx-auto">
            You haven't placed any orders yet. Explore our latest fashion collections!
          </p>
          <Link
            href="/shop"
            className="inline-flex items-center gap-2 bg-black hover:bg-gray-800 text-white font-medium text-xs px-6 py-3 rounded-[2px] transition-all shadow-xs"
          >
            <span>Explore Catalog</span>
            <ArrowRight size={14} />
          </Link>
        </div>
      ) : (
        <>
          <div className="space-y-4">
          {orders.map((order) => {
            const receivingInfo = getOrderReceivingInfo(order);
            const firstItem = order.items && order.items.length > 0 ? order.items[0] : null;

            return (
              <Link
                key={order.id}
                href={`/profile/orders/${order.id}`}
                className="block bg-white border border-gray-200 hover:border-black rounded-[2px] p-5 shadow-2xs hover:shadow-md transition-all duration-200 group cursor-pointer"
              >
                <div className="flex items-center justify-between gap-4">
                  {/* Left: Product Photo & Receiving Details */}
                  <div className="flex items-center gap-4">
                    {/* Product Photo */}
                    <div className="relative w-20 h-24 bg-gray-100 rounded-[2px] overflow-hidden border border-gray-200 shrink-0 flex items-center justify-center">
                      <img
                        src={resolveSafeImageUrl(
                          firstItem?.imageUrl || (firstItem as any)?.image || (firstItem as any)?.productImage,
                          { category: firstItem?.productName }
                        )}
                        alt={firstItem?.productName || 'YOX Product'}
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = resolveSafeImageUrl(null, { category: firstItem?.productName });
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />

                      {/* Multiple Items Indicator Badge */}
                      {order.items && order.items.length > 1 && (
                        <span className="absolute bottom-1 right-1 bg-black/80 text-white text-[9px] font-semibold px-1.5 py-0.5 rounded backdrop-blur-xs">
                          +{order.items.length - 1}
                        </span>
                      )}
                    </div>

                    {/* Receiving Details */}
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-gray-900 group-hover:text-black transition-colors">
                        {firstItem?.productName || `Order #${order.orderNumber}`}
                        {order.items && order.items.length > 1 && (
                          <span className="text-gray-500 font-normal ml-1">
                            (+{order.items.length - 1} more {order.items.length - 1 === 1 ? 'item' : 'items'})
                          </span>
                        )}
                      </p>

                      {/* Order Receiving Details in Green / Red / Custom Label */}
                      <p className={`text-sm lg:text-base ${receivingInfo.colorClass}`}>
                        {receivingInfo.text}
                      </p>

                      <p className="text-xs text-gray-500">
                        {receivingInfo.subText}
                      </p>
                    </div>
                  </div>

                  {/* Right Chevron indicating full card clickability */}
                  <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                    {order.orderStatus !== 'CANCELLED' &&
                      (order.paymentStatus === 'PAID' ||
                        (order.paymentMethod === 'COD' &&
                          ['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'RETURNED'].includes(
                            order.orderStatus
                          ))) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            invoicesApi
                              .downloadPdf(order.id, `YOX-Invoice-${order.orderNumber}.pdf`)
                              .catch((err) =>
                                toast.error(err?.response?.data?.message || 'Unable to download tax invoice')
                              );
                          }}
                          className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 hover:bg-black hover:text-white text-gray-800 border border-gray-200 transition-colors cursor-pointer"
                          title="Download Tax Invoice PDF"
                        >
                          <FileText size={12} />
                          <span>Tax Invoice</span>
                        </button>
                      )}
                    {order.orderStatus === 'DELIVERED' && (
                      <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 group-hover:bg-amber-100 transition-colors">
                        <Star size={12} className="fill-amber-400 text-amber-500" />
                        <span>Rate & Review</span>
                      </span>
                    )}
                    <span className="hidden sm:inline-block text-xs font-medium text-gray-600 group-hover:text-black transition-colors">
                      ₹{order.totalAmount}
                    </span>
                    <div className="w-9 h-9 rounded-full bg-gray-50 group-hover:bg-black text-gray-400 group-hover:text-white flex items-center justify-center transition-all">
                      <ChevronRight size={18} />
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>

        {/* Infinite Scroll Sentinel for Orders */}
        {hasMore && <div ref={sentinelRef} className="h-6 w-full" />}

        <InfiniteScrollStatus
          currentCount={orders.length}
          totalCount={totalOrders || orders.length}
          isLoadingMore={isLoadingMore}
          itemLabel="orders"
          showProgressBar={false}
        />
      </>
      )}
    </div>
  );
}
