'use client';

import React, { useEffect, useState, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ordersApi, BackendOrder, OrderStatus, PaymentStatus } from '@/lib/api/orders';
import { returnsApi, BackendReturn, InspectionResult } from '@/lib/api/returns';
import { shipmentsApi } from '@/lib/api/shipments';
import { printTaxInvoice, printShippingLabel } from '@/lib/order-documents';
import { openSafeExternalUrl } from '@/lib/html-escape';
import apiClient from '@/lib/axios';
import {
  ShoppingBag,
  Search,
  Filter,
  Eye,
  CheckCircle2,
  Package,
  Truck,
  XCircle,
  Clock,
  AlertCircle,
  Loader2,
  ArrowRight,
  MapPin,
  CreditCard,
  RotateCcw,
  RefreshCw,
  Check,
  ImageIcon,
  X,
  MessageSquare,
  User,
  Mail,
  Phone,
  Copy,
  Calendar,
  DollarSign,
  TrendingUp,
  Box,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  Building2,
  Navigation,
  LayoutGrid,
  List,
  FileText,
  Printer,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pagination } from '@/components/ui/pagination';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/components/admin/unsaved-changes';
import { useReasonDialog } from '@/components/ui/confirm-dialog';
import {
  ReturnDetailsDialog,
  RETURN_STATUS_CONFIG as RET_STATUS_CONFIG,
  RETURN_REASON_MAP,
} from '@/components/admin/return-details-dialog';

// Status styling configuration
const STATUS_CONFIG: Record<
  OrderStatus,
  { label: string; badge: string; border: string; bg: string; text: string; icon: any; description: string }
> = {
  PLACED: {
    label: 'Placed',
    badge: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-900',
    border: 'border-blue-500',
    bg: 'bg-blue-500',
    text: 'text-blue-600 dark:text-blue-400',
    icon: Clock,
    description: 'Order received from customer and awaiting initial verification.',
  },
  CONFIRMED: {
    label: 'Confirmed',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-400 dark:border-indigo-900',
    border: 'border-indigo-500',
    bg: 'bg-indigo-500',
    text: 'text-indigo-600 dark:text-indigo-400',
    icon: ShieldCheck,
    description: 'Order verified and approved for inventory picking.',
  },
  PACKED: {
    label: 'Packed',
    badge: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-400 dark:border-purple-900',
    border: 'border-purple-500',
    bg: 'bg-purple-500',
    text: 'text-purple-600 dark:text-purple-400',
    icon: Package,
    description: 'Items boxed, labeled, and staged for courier pickup.',
  },
  SHIPPED: {
    label: 'Shipped',
    badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900',
    border: 'border-amber-500',
    bg: 'bg-amber-500',
    text: 'text-amber-600 dark:text-amber-400',
    icon: Truck,
    description: 'Package handed over to logistics partner with tracking code.',
  },
  OUT_FOR_DELIVERY: {
    label: 'Out for Delivery',
    badge: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-900',
    border: 'border-orange-500',
    bg: 'bg-orange-500',
    text: 'text-orange-600 dark:text-orange-400',
    icon: Navigation,
    description: 'Delivery executive is en route to customer destination address.',
  },
  DELIVERED: {
    label: 'Delivered',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-900',
    border: 'border-emerald-500',
    bg: 'bg-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
    icon: CheckCircle2,
    description: 'Order successfully handed over and received by the customer.',
  },
  CANCELLED: {
    label: 'Cancelled',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900',
    border: 'border-rose-500',
    bg: 'bg-rose-500',
    text: 'text-rose-600 dark:text-rose-400',
    icon: XCircle,
    description: 'Order voided and reserved inventory pool restored.',
  },
  RETURNED: {
    label: 'Returned',
    badge: 'bg-zinc-100 text-zinc-800 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
    border: 'border-zinc-500',
    bg: 'bg-zinc-500',
    text: 'text-zinc-600 dark:text-zinc-400',
    icon: RotateCcw,
    description: 'Items returned by customer and received at warehouse.',
  },
};

const PAYMENT_STATUS_CONFIG: Record<PaymentStatus, { label: string; badge: string }> = {
  PAID: { label: 'Paid', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-900' },
  PENDING: { label: 'Pending', badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900' },
  FAILED: { label: 'Failed', badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-900' },
  REFUND_PROCESSING: { label: 'Refund Processing', badge: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-900' },
  REFUNDED: { label: 'Refunded', badge: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-400 dark:border-purple-900' },
  PARTIALLY_REFUNDED: { label: 'Partially Refunded', badge: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-400 dark:border-violet-900' },
};

const FULFILLMENT_STEPS: OrderStatus[] = [
  'PLACED',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

function AdminOrdersContent() {
  const { ask: askReason, dialog: reasonDialog } = useReasonDialog();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const orderIdParam = searchParams.get('orderId');
  const returnIdParam = searchParams.get('returnId');

  const [activeTab, setActiveTab] = useState<'orders' | 'returns'>(() =>
    tabParam === 'returns' ? 'returns' : 'orders'
  );

  useEffect(() => {
    if (tabParam === 'returns') {
      setActiveTab('returns');
    } else if (tabParam === 'orders' || (!tabParam && orderIdParam)) {
      setActiveTab('orders');
    }
  }, [tabParam, orderIdParam]);

  // Orders State
  const [orders, setOrders] = useState<BackendOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<BackendOrder | null>(null);

  // Returns State
  const [returns, setReturns] = useState<BackendReturn[]>([]);
  const [loadingReturns, setLoadingReturns] = useState(false);
  const [previewPhotos, setPreviewPhotos] = useState<string[] | null>(null);
  const [selectedReturn, setSelectedReturn] = useState<BackendReturn | null>(null);
  const [returnSearchQuery, setReturnSearchQuery] = useState('');
  const [returnStatusFilter, setReturnStatusFilter] = useState<string>('all');
  const [returnReasonFilter, setReturnReasonFilter] = useState<string>('all');
  const [returnInspectionFilter, setReturnInspectionFilter] = useState<string>('all');
  const [returnViewMode, setReturnViewMode] = useState<'cards' | 'table'>('cards');

  // Ship Order Modal State
  const [shippingOrder, setShippingOrder] = useState<BackendOrder | null>(null);
  const [trackingNumber, setTrackingNumber] = useState('');
  const [deliveryPartner, setDeliveryPartner] = useState('BlueDart / Delhivery');
  const [isUpdating, setIsUpdating] = useState(false);

  // Return Management Handlers
  const [schedulingReturn, setSchedulingReturn] = useState<BackendReturn | null>(null);
  const [pickupDateInput, setPickupDateInput] = useState('');
  const [pickupTimeSlotInput, setPickupTimeSlotInput] = useState('10:00 AM - 02:00 PM');
  const [pickupAgentNameInput, setPickupAgentNameInput] = useState('Ramesh Kumar (YOX Express)');
  const [pickupAgentPhoneInput, setPickupAgentPhoneInput] = useState('+91 98765 43210');

  const [refundingReturn, setRefundingReturn] = useState<BackendReturn | null>(null);
  const [refundAmountInput, setRefundAmountInput] = useState<number>(0);
  const [refundMethodInput, setRefundMethodInput] = useState('UPI / Original Payment Method');
  const [refundTxnIdInput, setRefundTxnIdInput] = useState('');

  // Cancelled Order Direct Refund Modal State
  const [refundingOrder, setRefundingOrder] = useState<BackendOrder | null>(null);
  const [orderRefundAmount, setOrderRefundAmount] = useState(0);
  const [orderRefundTxnId, setOrderRefundTxnId] = useState('');
  const [isRefundingOrder, setIsRefundingOrder] = useState(false);

  // Unsaved-changes guards for the action dialogs
  const shippingGuard = useUnsavedChanges({
    label: 'the shipment details',
    active: !!shippingOrder,
    value: { trackingNumber, deliveryPartner },
    resetKey: shippingOrder?.id,
    onSave: () => handleConfirmShipment(),
  });
  const pickupGuard = useUnsavedChanges({
    label: 'the return pickup schedule',
    active: !!schedulingReturn,
    value: { pickupDateInput, pickupTimeSlotInput, pickupAgentNameInput, pickupAgentPhoneInput },
    resetKey: schedulingReturn?.id,
    onSave: () => handleConfirmSchedulePickup(),
  });
  // Refunds move money, so the prompt only offers "Keep editing" / "Discard" for them.
  const returnRefundGuard = useUnsavedChanges({
    label: 'this refund',
    active: !!refundingReturn,
    value: { refundAmountInput, refundMethodInput, refundTxnIdInput },
    resetKey: refundingReturn?.id,
    disableSave: true,
  });
  const orderRefundGuard = useUnsavedChanges({
    label: 'this refund',
    active: !!refundingOrder,
    value: { orderRefundAmount, orderRefundTxnId },
    resetKey: refundingOrder?.id,
    disableSave: true,
  });

  // Orders Pagination
  const [orderPage, setOrderPage] = useState(1);
  const [orderItemsPerPage, setOrderItemsPerPage] = useState(10);

  // Returns Pagination
  const [returnPage, setReturnPage] = useState(1);
  const [returnItemsPerPage, setReturnItemsPerPage] = useState(10);

  const fetchAllOrders = async (quiet = false) => {
    try {
      if (!quiet) setIsLoading(true);
      const pageSize = 200;
      const firstPage = await ordersApi.getAllOrdersAdmin(1, pageSize);
      let allOrders = firstPage.orders || [];

      if (firstPage.totalPages > 1) {
        const maxPagesToFetch = Math.min(firstPage.totalPages, 5);
        const remainingPromises = [];
        for (let p = 2; p <= maxPagesToFetch; p++) {
          remainingPromises.push(ordersApi.getAllOrdersAdmin(p, pageSize));
        }
        const remainingPages = await Promise.all(remainingPromises);
        allOrders = allOrders.concat(...remainingPages.map((r) => r.orders || []));
      }

      setOrders(allOrders);
    } catch (error: any) {
      if (!quiet) {
        console.error('Failed to fetch admin orders:', error);
        toast.error(error?.response?.data?.message || 'Failed to retrieve orders list.');
      }
    } finally {
      if (!quiet) setIsLoading(false);
    }
  };

  const fetchAllReturns = async (quiet = false) => {
    try {
      if (!quiet) setLoadingReturns(true);
      const pageSize = 100;
      const firstPage = await returnsApi.getAllReturnsAdmin(1, pageSize);
      let allReturns = firstPage.data || [];

      const totalPages = Math.max(1, Math.ceil((firstPage.total || 0) / pageSize));
      if (totalPages > 1) {
        const maxPagesToFetch = Math.min(totalPages, 5);
        const remainingPromises = [];
        for (let p = 2; p <= maxPagesToFetch; p++) {
          remainingPromises.push(returnsApi.getAllReturnsAdmin(p, pageSize));
        }
        const remainingPages = await Promise.all(remainingPromises);
        allReturns = allReturns.concat(...remainingPages.map((r) => r.data || []));
      }

      setReturns(allReturns);
    } catch (error: any) {
      if (!quiet) {
        console.error('Failed to fetch admin returns:', error);
        toast.error(error?.response?.data?.message || 'Failed to retrieve returns list.');
      }
    } finally {
      if (!quiet) setLoadingReturns(false);
    }
  };

  useEffect(() => {
    fetchAllOrders();
    fetchAllReturns();
  }, []);

  // Update selected order in-sync if orders list is updated
  useEffect(() => {
    if (selectedOrder) {
      const refreshed = orders.find((o) => o.id === selectedOrder.id || o.orderNumber === selectedOrder.orderNumber);
      if (refreshed) setSelectedOrder(refreshed);
    }
  }, [orders]);

  // Update selected return in-sync if returns list is updated
  useEffect(() => {
    if (selectedReturn) {
      const refreshed = returns.find((r) => r.id === selectedReturn.id);
      if (refreshed) setSelectedReturn(refreshed);
    }
  }, [returns]);

  const openSpecificOrder = async (key: string) => {
    if (!key) return;
    const cleanKey = key.replace(/^#/, '').trim();
    const cleanLower = cleanKey.toLowerCase();

    setActiveTab('orders');

    // 1. Show existing version immediately if present for fast responsiveness
    const matched = orders.find(
      (o) =>
        o.id.toLowerCase() === cleanLower ||
        o.orderNumber?.toLowerCase() === cleanLower ||
        o.orderNumber?.replace(/^#/, '').toLowerCase() === cleanLower
    );

    if (matched) {
      setSelectedOrder(matched);
    }

    // 2. ALWAYS fetch fresh order state from server to reflect latest status (e.g. CANCELLED, RETURNED, CONFIRMED)
    try {
      const fetched = await ordersApi.getOrderById(cleanKey);
      if (fetched && (fetched.id || fetched.orderNumber)) {
        setSelectedOrder(fetched);
        setOrders((prev) => {
          const index = prev.findIndex(
            (o) => o.id === fetched.id || o.orderNumber === fetched.orderNumber
          );
          if (index !== -1) {
            const updated = [...prev];
            updated[index] = fetched;
            return updated;
          }
          return [fetched, ...prev];
        });
      }
    } catch (err) {
      console.error('Failed to fetch specific order for modal:', err);
    }
  };

  const handleCloseOrderModal = () => {
    setSelectedOrder(null);
    if (typeof window !== 'undefined') {
      if (window.location.search.includes('orderId')) {
        const url = new URL(window.location.href);
        url.searchParams.delete('orderId');
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
      }
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    }
  };

  const handleCloseReturnModal = () => {
    setSelectedReturn(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      let changed = false;
      if (url.searchParams.has('returnId')) {
        url.searchParams.delete('returnId');
        changed = true;
      }
      if (url.searchParams.has('orderId')) {
        url.searchParams.delete('orderId');
        changed = true;
      }
      if (changed) {
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
      }
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    }
  };

  const handleTabChange = (tab: 'orders' | 'returns') => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (tab === 'returns') {
        url.searchParams.set('tab', 'returns');
      } else {
        url.searchParams.delete('tab');
      }
      url.searchParams.delete('returnId');
      url.searchParams.delete('orderId');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    }
  };

  // Track auto-opened returns and orders to prevent repetitive re-opening loops from polling
  const autoOpenedReturnKeyRef = useRef<string | null>(null);
  const autoOpenedOrderKeyRef = useRef<string | null>(null);

  // Auto-open specific order modal when orderIdParam is present
  useEffect(() => {
    if (orderIdParam && activeTab !== 'returns') {
      const cleanKey = orderIdParam.replace(/^#/, '').toLowerCase();
      if (autoOpenedOrderKeyRef.current !== cleanKey) {
        autoOpenedOrderKeyRef.current = cleanKey;
        openSpecificOrder(orderIdParam);
      }
    }
  }, [orderIdParam, orders.length, activeTab]);

  // Listen for direct open event from notification dropdown
  useEffect(() => {
    const handleOpenOrderEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ orderId?: string }>;
      const orderId = customEvent.detail?.orderId;
      if (orderId) {
        openSpecificOrder(orderId);
      }
    };

    window.addEventListener('admin:open-order', handleOpenOrderEvent);
    return () => {
      window.removeEventListener('admin:open-order', handleOpenOrderEvent);
    };
  }, [orders]);

  // Listen for real-time order / return updates from SSE & notifications
  useEffect(() => {
    const handleOrderUpdateEvent = async (e: Event) => {
      const customEvent = e as CustomEvent<{ type?: string; orderId?: string }>;
      const { orderId } = customEvent.detail || {};

      // Refetch orders & returns lists quietly in real time
      await fetchAllOrders(true);
      await fetchAllReturns(true);

      // If this specific order is currently open in the dialog, refresh it immediately
      if (orderId) {
        const cleanId = String(orderId).replace(/^#/, '');
        try {
          const fresh = await ordersApi.getOrderById(cleanId);
          if (fresh) {
            setSelectedOrder((current) => {
              if (
                current &&
                (current.id === fresh.id || current.orderNumber === fresh.orderNumber)
              ) {
                return fresh;
              }
              return current;
            });
          }
        } catch {}
      }
    };

    window.addEventListener('admin:order-updated', handleOrderUpdateEvent);
    return () => {
      window.removeEventListener('admin:order-updated', handleOrderUpdateEvent);
    };
  }, []);

  // Background safety refresh every 60s (primary updates arrive via real-time SSE events)
  useEffect(() => {
    const interval = setInterval(() => {
      fetchAllOrders(true);
      fetchAllReturns(true);
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  // Auto-paginate and scroll to return when returnIdParam or orderIdParam is present on returns tab
  useEffect(() => {
    if (activeTab === 'returns' && returns.length > 0 && (returnIdParam || orderIdParam)) {
      const cleanReturnId = returnIdParam?.toLowerCase();
      const cleanOrderId = orderIdParam?.replace(/^#/, '').toLowerCase();
      const key = `${cleanReturnId || ''}_${cleanOrderId || ''}`;

      // Prevent re-opening or re-scrolling repeatedly when returns list is refreshed by polling
      if (autoOpenedReturnKeyRef.current === key) {
        return;
      }

      const idx = returns.findIndex((r) => {
        const matchReturn =
          cleanReturnId &&
          (r.id.toLowerCase() === cleanReturnId || r.id.toLowerCase().startsWith(cleanReturnId));
        const matchOrder =
          cleanOrderId &&
          (r.orderId.toLowerCase() === cleanOrderId || r.orderId.toLowerCase().includes(cleanOrderId));
        return matchReturn || matchOrder;
      });

      if (idx !== -1) {
        autoOpenedReturnKeyRef.current = key;
        const targetPage = Math.floor(idx / returnItemsPerPage) + 1;
        setReturnPage(targetPage);
        const targetReturn = returns[idx];
        setSelectedReturn(targetReturn);
        setTimeout(() => {
          const el = document.getElementById(`return-row-${targetReturn.id}`);
          if (el) {
            const mainEl = el.closest('main');
            if (mainEl) {
              const mainRect = mainEl.getBoundingClientRect();
              const elRect = el.getBoundingClientRect();
              const relativeTop = elRect.top - mainRect.top + mainEl.scrollTop;
              mainEl.scrollTo({
                top: Math.max(0, relativeTop - 100),
                behavior: 'smooth',
              });
            }
          }
          if (typeof window !== 'undefined' && window.scrollY !== 0) {
            window.scrollTo(0, 0);
          }
        }, 200);
      }
    }
  }, [activeTab, returnIdParam, orderIdParam, returns, returnItemsPerPage]);

  // Summary Metrics
  const stats = useMemo(() => {
    const totalOrders = orders.length;
    const pendingProcessing = orders.filter((o) =>
      ['PLACED', 'CONFIRMED', 'PACKED'].includes(o.orderStatus)
    ).length;
    const inTransit = orders.filter((o) =>
      ['SHIPPED', 'OUT_FOR_DELIVERY'].includes(o.orderStatus)
    ).length;
    const delivered = orders.filter((o) => o.orderStatus === 'DELIVERED').length;
    const totalRevenue = orders
      .filter((o) => o.orderStatus !== 'CANCELLED')
      .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

    return {
      totalOrders,
      pendingProcessing,
      inTransit,
      delivered,
      totalRevenue,
    };
  }, [orders]);

  // Order Counts by Status
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: orders.length };
    orders.forEach((o) => {
      counts[o.orderStatus] = (counts[o.orderStatus] || 0) + 1;
    });
    return counts;
  }, [orders]);

  // Filtered Orders
  const filteredOrders = useMemo(() => {
    let list = [...orders];

    if (statusFilter !== 'all') {
      list = list.filter((o) => o.orderStatus === statusFilter);
    }

    if (paymentFilter !== 'all') {
      list = list.filter((o) => o.paymentStatus === paymentFilter);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((o) => {
        const orderNum = o.orderNumber?.toLowerCase() || '';
        const custName = (o.customer?.fullName || o.shippingAddress?.fullName || '').toLowerCase();
        const custEmail = (o.customer?.email || '').toLowerCase();
        const custPhone = (o.customer?.phone || o.shippingAddress?.phone || '').toLowerCase();
        const city = (o.shippingAddress?.city || '').toLowerCase();
        const notes = (o.notes || '').toLowerCase();
        const items = o.items?.map((it) => it.productName.toLowerCase()).join(' ') || '';

        return (
          orderNum.includes(q) ||
          custName.includes(q) ||
          custEmail.includes(q) ||
          custPhone.includes(q) ||
          city.includes(q) ||
          notes.includes(q) ||
          items.includes(q)
        );
      });
    }

    return list;
  }, [orders, statusFilter, paymentFilter, searchQuery]);

  // Pagination for Orders
  const totalOrderPages = Math.max(1, Math.ceil(filteredOrders.length / orderItemsPerPage));
  const paginatedOrders = useMemo(() => {
    const start = (orderPage - 1) * orderItemsPerPage;
    return filteredOrders.slice(start, start + orderItemsPerPage);
  }, [filteredOrders, orderPage, orderItemsPerPage]);

  // Return Summary Metrics
  const returnStats = useMemo(() => {
    const total = returns.length;
    const requested = returns.filter((r) => r.status === 'REQUESTED').length;
    const inTransit = returns.filter((r) =>
      ['RETURN_SHIPPED', 'PICKUP_SCHEDULED', 'PICKED_UP'].includes(r.status)
    ).length;
    const needsInspection = returns.filter((r) => r.status === 'RECEIVED').length;
    const readyForRefund = returns.filter((r) =>
      ['INSPECTED', 'REFUND_PENDING'].includes(r.status)
    ).length;
    const refunded = returns.filter((r) => r.status === 'REFUNDED').length;
    const totalRefundedAmt = returns
      .filter((r) => r.status === 'REFUNDED')
      .reduce((sum, r) => sum + (r.refundAmount || 0), 0);

    return {
      total,
      requested,
      inTransit,
      needsInspection,
      readyForRefund,
      refunded,
      totalRefundedAmt,
    };
  }, [returns]);

  // Return Counts by Status
  const returnStatusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: returns.length };
    returns.forEach((r) => {
      counts[r.status] = (counts[r.status] || 0) + 1;
    });
    return counts;
  }, [returns]);

  // Filtered Returns
  const filteredReturns = useMemo(() => {
    let list = [...returns];

    if (returnStatusFilter !== 'all') {
      list = list.filter((r) => r.status === returnStatusFilter);
    }

    if (returnReasonFilter !== 'all') {
      list = list.filter((r) => r.reason === returnReasonFilter);
    }

    if (returnInspectionFilter !== 'all') {
      if (returnInspectionFilter === 'PENDING') {
        list = list.filter((r) => !r.inspectionResult);
      } else {
        list = list.filter((r) => r.inspectionResult === returnInspectionFilter);
      }
    }

    if (returnSearchQuery.trim()) {
      const q = returnSearchQuery.toLowerCase();
      list = list.filter((r) => {
        const retId = r.id.toLowerCase();
        const ordId = r.orderId.toLowerCase();
        const reason = (r.reason || '').toLowerCase();
        const note = (r.customerNote || '').toLowerCase();
        const trk = (r.courierTrackingNumber || '').toLowerCase();
        const courier = (r.courierName || '').toLowerCase();
        const acctName = (r.refundBankDetails?.accountHolderName || '').toLowerCase();

        // Also search within matched order details
        const ord = orders.find((o) => o.id === r.orderId || o.orderNumber === r.orderId);
        const ordNum = (ord?.orderNumber || '').toLowerCase();
        const custName = (ord?.customer?.fullName || ord?.shippingAddress?.fullName || '').toLowerCase();
        const custEmail = (ord?.customer?.email || '').toLowerCase();
        const itemNames = ord?.items?.map((it) => it.productName.toLowerCase()).join(' ') || '';

        return (
          retId.includes(q) ||
          ordId.includes(q) ||
          ordNum.includes(q) ||
          custName.includes(q) ||
          custEmail.includes(q) ||
          itemNames.includes(q) ||
          reason.includes(q) ||
          note.includes(q) ||
          trk.includes(q) ||
          courier.includes(q) ||
          acctName.includes(q)
        );
      });
    }

    return list;
  }, [
    returns,
    returnStatusFilter,
    returnReasonFilter,
    returnInspectionFilter,
    returnSearchQuery,
    orders,
  ]);

  // Pagination for Returns
  const totalReturnPages = Math.max(1, Math.ceil(filteredReturns.length / returnItemsPerPage));
  const paginatedReturns = useMemo(() => {
    const start = (returnPage - 1) * returnItemsPerPage;
    return filteredReturns.slice(start, start + returnItemsPerPage);
  }, [filteredReturns, returnPage, returnItemsPerPage]);

  // Advance Order status along state machine
  const advanceOrder = async (id: string, currentStatus: OrderStatus) => {
    if (currentStatus === 'DELIVERED') {
      toast.error('This order is already delivered and cannot be advanced further.');
      return;
    }
    try {
      setIsUpdating(true);
      let updated: BackendOrder | null = null;
      let msg = '';

      if (currentStatus === 'PLACED') {
        const target = orders.find((o) => o.id === id) || (selectedOrder?.id === id ? selectedOrder : null);
        if (target && target.paymentMethod !== 'COD' && target.paymentStatus !== 'PAID') {
          toast.error(`Cannot accept order #${target.orderNumber}: Online payment status is ${target.paymentStatus}. Payment must be completed first.`);
          setIsUpdating(false);
          return;
        }
        updated = await ordersApi.confirmOrder(id);
        if (updated?.shiprocketOrderId) {
          msg = 'Order accepted! Shiprocket courier pickup scheduled & registered.';
        } else {
          toast.warning('Order accepted in store, but Shiprocket courier booking did not complete. Check courier settings or retry booking.');
        }
      } else if (currentStatus === 'CONFIRMED') {
        updated = await ordersApi.packOrder(id);
        msg = 'Order packed and ready for carrier dispatch';
      } else if (currentStatus === 'PACKED') {
        const target = orders.find((o) => o.id === id) || (selectedOrder?.id === id ? selectedOrder : undefined);
        if (target) {
          setShippingOrder(target);
          setTrackingNumber(target.trackingNumber || `TRK-${Date.now().toString().slice(-7)}`);
        }
        setIsUpdating(false);
        return;
      } else if (currentStatus === 'SHIPPED') {
        updated = await ordersApi.outForDelivery(id);
        msg = 'Order marked Out for Delivery';
      } else if (currentStatus === 'OUT_FOR_DELIVERY') {
        updated = await ordersApi.deliverOrder(id);
        msg = 'Order marked as Delivered successfully';
      }

      if (updated) {
        if (msg) toast.success(msg);
        setOrders((prev) => prev.map((o) => (o.id === id ? updated! : o)));
        if (selectedOrder?.id === id) {
          setSelectedOrder(updated);
        }
      }
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to progress order status.');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleSyncCourierStatus = async (orderId: string) => {
    try {
      setIsUpdating(true);
      const res = await shipmentsApi.syncCourierStatus(orderId);
      toast.success(`Shiprocket courier status synced: ${res.status}`);
      const fresh = await ordersApi.getOrderById(orderId);
      if (fresh) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? fresh : o)));
        if (selectedOrder?.id === orderId) setSelectedOrder(fresh);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to sync courier tracking');
    } finally {
      setIsUpdating(false);
    }
  };

  const handlePrintLabel = async (orderId: string, directUrl?: string | null) => {
    const targetOrder = orders.find((o) => o.id === orderId) || (selectedOrder?.id === orderId ? selectedOrder : null);
    if (!targetOrder) {
      toast.error('Order details not found to print label');
      return;
    }
    if (targetOrder.orderStatus === 'PLACED') {
      toast.warning("Order has not been accepted yet. Please click 'Accept & Book Shiprocket' first to generate courier booking and official AWB.");
      return;
    }
    if (targetOrder.orderStatus === 'CANCELLED') {
      toast.error('Cannot print shipping label for a cancelled order.');
      return;
    }
    if (directUrl && openSafeExternalUrl(directUrl)) {
      return;
    }
    try {
      const res = await shipmentsApi.getLabelUrl(orderId).catch(() => null);
      if (res?.labelUrl && openSafeExternalUrl(res.labelUrl)) {
        return;
      }
    } catch {}
    if (!targetOrder.trackingNumber) {
      toast.warning("No courier AWB tracking code assigned yet. Please click 'Accept & Book Shiprocket' first.");
      return;
    }
    printShippingLabel(targetOrder);
  };

  const handlePrintInvoice = async (orderId: string, _directUrl?: string | null) => {
    const targetOrder = orders.find((o) => o.id === orderId) || (selectedOrder?.id === orderId ? selectedOrder : null);
    if (!targetOrder) {
      toast.error('Order details not found to download YOX Tax Invoice');
      return;
    }
    // Always download authoritative YOX Tax Invoice PDF (never substitute Shiprocket invoiceUrl)
    await printTaxInvoice(targetOrder);
  };

  // Direct Status Update for Admin
  const handleDirectStatusChange = async (orderId: string, newStatus: OrderStatus) => {
    const target = orders.find((o) => o.id === orderId);
    if (target?.orderStatus === 'DELIVERED') {
      toast.error('Delivered orders are final and cannot be modified.');
      return;
    }
    if (target?.orderStatus === 'CANCELLED') {
      toast.error('Cancelled orders cannot be modified.');
      return;
    }
    if (newStatus === 'CANCELLED') {
      handleAdminCancel(orderId);
      return;
    }
    if (newStatus === 'SHIPPED') {
      if (target) {
        setShippingOrder(target);
        setTrackingNumber(`TRK-${Date.now().toString().slice(-7)}`);
      }
      return;
    }

    try {
      setIsUpdating(true);
      const updated = await ordersApi.updateStatusAdmin(orderId, newStatus);
      toast.success(`Order status updated to ${newStatus}`);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to update order status');
    } finally {
      setIsUpdating(false);
    }
  };

  // Confirm Shipment
  const handleConfirmShipment = async () => {
    if (!shippingOrder) return;
    if (!trackingNumber.trim()) {
      toast.error('Please enter a valid tracking number');
      return;
    }

    try {
      setIsUpdating(true);
      const updated = await ordersApi.shipOrder(shippingOrder.id, trackingNumber, deliveryPartner);

      try {
        const ship = await shipmentsApi.getShipmentByOrder(shippingOrder.id);
        if (ship?.id) {
          await shipmentsApi.updateShipmentStatus(ship.id, 'SHIPPED', `Tracking: ${trackingNumber}`);
        }
      } catch (e) {
        // non-blocking fallback
      }

      toast.success(`Order shipped successfully with tracking #${trackingNumber}`);
      setOrders((prev) => prev.map((o) => (o.id === shippingOrder.id ? updated : o)));
      setShippingOrder(null);
      setTrackingNumber('');
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to mark order as shipped.');
    } finally {
      setIsUpdating(false);
    }
  };

  // Admin Cancel
  const handleAdminCancel = async (id: string) => {
    const reason = await askReason({
      title: 'Cancel this order?',
      description: 'The order will be cancelled and reserved inventory will be restored.',
      confirmLabel: 'Cancel order',
      placeholder: 'Reason for cancellation',
      destructive: true,
    });
    if (!reason) return;
    try {
      setIsUpdating(true);
      const updated = await ordersApi.cancelOrder(id, reason);
      toast.success('Order cancelled and reserved inventory restored.');
      setOrders((prev) => prev.map((o) => (o.id === id ? updated : o)));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to cancel order.');
    } finally {
      setIsUpdating(false);
    }
  };

  // Returns Handlers
  const handleApproveReturn = async (id: string) => {
    try {
      setIsUpdating(true);
      const updated = await returnsApi.approveReturn(id);
      const trackingMsg = updated.courierTrackingNumber
        ? ` Reverse pickup scheduled with ${updated.courierName || 'Shiprocket'} (AWB: ${updated.courierTrackingNumber}).`
        : '';
      toast.success(`Return request approved!${trackingMsg}`);
      setReturns((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === id ? updated : prev));
      fetchAllOrders(true);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to approve return request.');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRejectReturn = async (id: string) => {
    const reason = await askReason({
      title: 'Reject this return?',
      description: 'The customer will see this reason with the rejected return.',
      confirmLabel: 'Reject return',
      placeholder: 'Reason for rejecting the return',
      destructive: true,
    });
    if (!reason) return;
    try {
      const updated = await returnsApi.rejectReturn(id, reason);
      toast.success('Return request rejected');
      setReturns((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === id ? updated : prev));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to reject return request.');
    }
  };

  const handleOpenSchedulePickup = (ret: BackendReturn) => {
    setSchedulingReturn(ret);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    setPickupDateInput(tomorrow);
    setPickupTimeSlotInput('10:00 AM - 02:00 PM');
    setPickupAgentNameInput('Ramesh Kumar (YOX Express)');
    setPickupAgentPhoneInput('+91 98765 43210');
  };

  const handleConfirmSchedulePickup = async () => {
    if (!schedulingReturn) return;
    try {
      setIsUpdating(true);
      const updated = await returnsApi.schedulePickup(schedulingReturn.id, {
        pickupDate: pickupDateInput,
        pickupTimeSlot: pickupTimeSlotInput,
        pickupAgentName: pickupAgentNameInput,
        pickupAgentPhone: pickupAgentPhoneInput,
      });
      toast.success('Return pickup scheduled with delivery executive assigned!');
      setReturns((prev) => prev.map((r) => (r.id === schedulingReturn.id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === schedulingReturn.id ? updated : prev));
      setSchedulingReturn(null);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to schedule pickup.');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleReceiveReturn = async (id: string) => {
    try {
      const updated = await returnsApi.receiveReturn(id);
      toast.success('Return marked as received at warehouse');
      setReturns((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === id ? updated : prev));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to mark received.');
    }
  };

  const handleInspectReturn = async (id: string, condition: InspectionResult) => {
    try {
      const updated = await returnsApi.inspectReturn(id, condition);
      toast.success(`Return inspected as ${condition}. Inventory updated!`);
      setReturns((prev) => prev.map((r) => (r.id === id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === id ? updated : prev));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to record inspection.');
    }
  };

  const handleOpenProcessRefund = (ret: BackendReturn) => {
    setRefundingReturn(ret);
    const ord = orders.find((o) => o.id === ret.orderId || o.orderNumber === ret.orderId);
    const itm = ord?.items?.find((i) => i.variantId === ret.orderItemId || (i as any).id === ret.orderItemId || i.productId === ret.orderItemId) || ord?.items?.[0];
    const calculatedRefund = ret.refundAmount || (itm?.unitPrice ? Number((itm.unitPrice * ret.quantity).toFixed(2)) : 0);
    setRefundAmountInput(calculatedRefund);
    setRefundMethodInput('UPI / Original Payment Method');
    setRefundTxnIdInput(`REF-${Date.now().toString().substring(5)}`);
  };

  const handleConfirmProcessRefund = async () => {
    if (!refundingReturn) return;
    if (!(Number(refundAmountInput) > 0)) {
      toast.error('Please enter a valid positive refund amount');
      return;
    }
    try {
      setIsUpdating(true);
      const updated = await returnsApi.processRefundDirect(refundingReturn.id, {
        refundAmount: Number(refundAmountInput),
        refundMethod: refundMethodInput,
        refundTransactionId: refundTxnIdInput,
      });
      toast.success(`Refund of ₹${refundAmountInput} processed successfully!`);
      setReturns((prev) => prev.map((r) => (r.id === refundingReturn.id ? updated : r)));
      setSelectedReturn((prev) => (prev?.id === refundingReturn.id ? updated : prev));
      setRefundingReturn(null);
      fetchAllOrders(true);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to process refund.');
    } finally {
      setIsUpdating(false);
    }
  };

  const isOnlinePaidOrder = (order: BackendOrder | null) =>
    !!order && ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(String(order.paymentMethod || '').toUpperCase());

  const handleOpenOrderRefund = (order: BackendOrder) => {
    setRefundingOrder(order);
    setOrderRefundAmount(order.totalAmount || 0);
    // Online refunds get their reference from Razorpay; offline payouts need the real UTR
    setOrderRefundTxnId('');
  };

  const handleConfirmOrderRefund = async () => {
    if (!refundingOrder) return;
    if (!(orderRefundAmount > 0)) {
      toast.error('Refund amount must be greater than zero');
      return;
    }
    try {
      setIsRefundingOrder(true);
      // Executes the real refund (Razorpay for online payments) and records it against the order
      const refund = await returnsApi.processOrderRefund({
        orderId: refundingOrder.id,
        amount: Number(orderRefundAmount.toFixed(2)),
        reason: refundingOrder.cancelledReason
          ? `Order cancelled: ${refundingOrder.cancelledReason}`.slice(0, 500)
          : 'Order cancellation refund',
        transactionReference: orderRefundTxnId.trim() || undefined,
      });
      const updated = await ordersApi.getOrderById(refundingOrder.id);
      toast.success(
        refund?.status === 'COMPLETED'
          ? `Refund of ₹${refund.amount ?? orderRefundAmount} completed successfully.`
          : `Refund of ₹${refund?.amount ?? orderRefundAmount} initiated — awaiting gateway confirmation.`
      );
      setOrders((prev) => prev.map((o) => (o.id === refundingOrder.id ? updated : o)));
      if (selectedOrder && (selectedOrder.id === refundingOrder.id || selectedOrder.orderNumber === refundingOrder.orderNumber)) {
        setSelectedOrder(updated);
      }
      setRefundingOrder(null);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Failed to process the refund. Please try again.');
    } finally {
      setIsRefundingOrder(false);
    }
  };

  // Helper for next stage label:
  // 1. PLACED -> 'Accept & Book Shiprocket' (Admin accepts order & registers in Shiprocket)
  // 2. CONFIRMED -> 'Mark as Packed' (Admin company / warehouse staff picks & packs the parcel)
  // Subsequent stages (Shipped, Out for Delivery, Delivered) are driven automatically by courier scans & Shiprocket webhooks.
  const getNextStageInfo = (status: OrderStatus) => {
    switch (status) {
      case 'PLACED':
        return { label: 'Accept & Book Shiprocket', nextStatus: 'CONFIRMED' as OrderStatus, color: 'bg-emerald-600 hover:bg-emerald-700' };
      case 'CONFIRMED':
        return { label: 'Mark as Packed', nextStatus: 'PACKED' as OrderStatus, color: 'bg-indigo-600 hover:bg-indigo-700' };
      case 'PACKED':
        return { label: 'Mark Shipped', nextStatus: 'SHIPPED' as OrderStatus, color: 'bg-purple-600 hover:bg-purple-700' };
      default:
        return null;
    }
  };

  // Stepper helper
  const getStepState = (step: OrderStatus, currentStatus: OrderStatus) => {
    if (currentStatus === 'CANCELLED' || currentStatus === 'RETURNED') {
      return 'inactive';
    }
    const stepIdx = FULFILLMENT_STEPS.indexOf(step);
    const currIdx = FULFILLMENT_STEPS.indexOf(currentStatus);

    if (stepIdx < currIdx) return 'completed';
    if (stepIdx === currIdx) return 'current';
    return 'upcoming';
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-foreground">Order Management</h1>
          <p className="text-muted-foreground mt-1">
            Review and fulfill customer orders, advance delivery pipelines, audit returns, and issue refunds.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              fetchAllOrders();
              fetchAllReturns();
              toast.info('Orders & returns refreshed');
            }}
            disabled={isLoading || loadingReturns}
            className="h-9 font-medium"
          >
            {isLoading || loadingReturns ? (
              <Loader2 className="w-4 h-4 animate-spin mr-2" />
            ) : (
              <RefreshCw size={14} className="mr-2" />
            )}
            Refresh Data
          </Button>
        </div>
      </div>

      {/* KPI Stats Overview Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 md:gap-4">
        <div className="bg-card border rounded-xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Total Orders</span>
            <div className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <ShoppingBag size={16} />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl font-black tracking-tight">{stats.totalOrders}</span>
            <span className="text-[11px] text-muted-foreground block mt-0.5">All customer orders</span>
          </div>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Processing</span>
            <div className="p-1.5 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
              <Box size={16} />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl font-black text-amber-600 dark:text-amber-400 tracking-tight">
              {stats.pendingProcessing}
            </span>
            <span className="text-[11px] text-muted-foreground block mt-0.5">Placed, Confirmed & Packed</span>
          </div>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">In Transit</span>
            <div className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400">
              <Truck size={16} />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 tracking-tight">
              {stats.inTransit}
            </span>
            <span className="text-[11px] text-muted-foreground block mt-0.5">Shipped & Out for Delivery</span>
          </div>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Delivered</span>
            <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <CheckCircle2 size={16} />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tracking-tight">
              {stats.delivered}
            </span>
            <span className="text-[11px] text-muted-foreground block mt-0.5">Successfully completed</span>
          </div>
        </div>

        <div className="col-span-2 md:col-span-1 bg-card border rounded-xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Gross Revenue</span>
            <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
              <TrendingUp size={16} />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl font-black text-foreground tracking-tight">
              ₹{stats.totalRevenue.toLocaleString('en-IN')}
            </span>
            <span className="text-[11px] text-muted-foreground block mt-0.5">Active fulfillment total</span>
          </div>
        </div>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex items-center justify-between border-b pb-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-4 sm:gap-6 shrink-0">
          <button
            onClick={() => handleTabChange('orders')}
            className={`pb-3 text-sm font-bold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'orders'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <ShoppingBag size={16} />
            <span>Orders</span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                activeTab === 'orders' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
              }`}
            >
              {orders.length}
            </span>
          </button>

          <button
            onClick={() => handleTabChange('returns')}
            className={`pb-3 text-sm font-bold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'returns'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <RotateCcw size={16} />
            <span>Returns & Refunds</span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                activeTab === 'returns' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
              }`}
            >
              {returns.length}
            </span>
          </button>
        </div>
      </div>

      {/* ORDERS TAB CONTENT */}
      {activeTab === 'orders' ? (
        <div className="space-y-6">
          {/* Filter, Search & Status Pills Controls */}
          <div className="bg-card border rounded-2xl p-4 shadow-xs space-y-4">
            {/* Top Bar: Search & Payment Filter */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="relative flex-1 md:max-w-lg">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search order #, customer name, email, phone, city..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setOrderPage(1);
                  }}
                  className="pl-9 h-10 bg-background text-sm"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5 whitespace-nowrap">
                  <CreditCard size={14} /> Payment:
                </span>
                <select
                  value={paymentFilter}
                  onChange={(e) => {
                    setPaymentFilter(e.target.value);
                    setOrderPage(1);
                  }}
                  className="h-10 flex-1 md:flex-none min-w-0 text-xs font-semibold border rounded-lg px-3 bg-background text-foreground"
                >
                  <option value="all">All Payment Statuses</option>
                  <option value="PAID">Paid Only</option>
                  <option value="PENDING">Pending Only</option>
                  <option value="REFUND_PROCESSING">Refund Processing</option>
                  <option value="PARTIALLY_REFUNDED">Partially Refunded</option>
                  <option value="REFUNDED">Refunded Only</option>
                  <option value="FAILED">Failed Only</option>
                </select>

                {(statusFilter !== 'all' || paymentFilter !== 'all' || searchQuery) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setStatusFilter('all');
                      setPaymentFilter('all');
                      setSearchQuery('');
                      setOrderPage(1);
                    }}
                    className="h-10 text-xs text-muted-foreground hover:text-foreground font-medium"
                  >
                    Reset
                  </Button>
                )}
              </div>
            </div>

            {/* Bottom Bar: Status Badges Carousel / Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-1 no-scrollbar text-xs">
              <button
                onClick={() => {
                  setStatusFilter('all');
                  setOrderPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  statusFilter === 'all'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <span>All Orders</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/10 dark:bg-white/15">
                  {statusCounts.all || 0}
                </span>
              </button>

              {(
                [
                  'PLACED',
                  'CONFIRMED',
                  'PACKED',
                  'SHIPPED',
                  'OUT_FOR_DELIVERY',
                  'DELIVERED',
                  'CANCELLED',
                ] as OrderStatus[]
              ).map((st) => {
                const cfg = STATUS_CONFIG[st];
                const count = statusCounts[st] || 0;
                const isSelected = statusFilter === st;

                return (
                  <button
                    key={st}
                    onClick={() => {
                      setStatusFilter(st);
                      setOrderPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <span>{cfg.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        isSelected ? 'bg-black/15 dark:bg-white/20' : 'bg-background text-muted-foreground border'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="bg-card border rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/50">
                    <div className="flex items-center gap-2.5">
                      <div className="h-5 w-24 bg-muted rounded-md" />
                      <div className="h-5 w-20 bg-muted rounded-full" />
                      <div className="h-4 w-32 bg-muted rounded-md" />
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-24 bg-muted rounded-xl" />
                      <div className="h-8 w-20 bg-muted rounded-xl" />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-8 gap-y-4">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 bg-muted rounded-full" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-32 bg-muted rounded-md" />
                        <div className="h-3 w-40 bg-muted rounded-md" />
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 bg-muted rounded-xl" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-28 bg-muted rounded-md" />
                        <div className="h-3 w-20 bg-muted rounded-md" />
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 ml-auto">
                      <div className="h-6 w-24 bg-muted rounded-md" />
                      <div className="h-4 w-16 bg-muted rounded-md" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="border rounded-2xl bg-card p-16 text-center max-w-lg mx-auto shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center mx-auto mb-4 text-muted-foreground">
                <ShoppingBag size={28} />
              </div>
              <h3 className="text-lg font-bold">No orders found</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                {searchQuery || statusFilter !== 'all' || paymentFilter !== 'all'
                  ? 'No customer orders match your active filter or search criteria.'
                  : 'There are currently no customer orders in the system.'}
              </p>
              {(searchQuery || statusFilter !== 'all' || paymentFilter !== 'all') && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all');
                    setPaymentFilter('all');
                    setSearchQuery('');
                  }}
                  className="mt-4 font-semibold text-xs"
                >
                  Clear All Filters
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Order Card Rows (No horizontal sliding/scrolling) */}
              <div className="space-y-3">
                {paginatedOrders.map((order) => {
                  const cfg = STATUS_CONFIG[order.orderStatus] || STATUS_CONFIG.PLACED;
                  const StatusIcon = cfg.icon;
                  const nextStage = getNextStageInfo(order.orderStatus);
                  const payCfg = PAYMENT_STATUS_CONFIG[order.paymentStatus] || PAYMENT_STATUS_CONFIG.PENDING;

                  const customerName =
                    order.customer?.fullName || order.shippingAddress?.fullName || 'Customer';
                  const customerContact =
                    order.customer?.email || order.shippingAddress?.phone || order.userId;
                  const totalItemCount =
                    order.items?.reduce((acc, it) => acc + (it.quantity || 1), 0) || 0;

                  const initials =
                    customerName
                      .trim()
                      .split(' ')
                      .map((n) => n[0])
                      .slice(0, 2)
                      .join('')
                      .toUpperCase() || 'CU';

                  return (
                    <div
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className="bg-card border rounded-2xl p-4 sm:p-5 hover:border-primary/50 hover:shadow-xs transition-all cursor-pointer group space-y-4 min-w-0"
                    >
                      {/* Top Header Bar: Order Number, Status, Tracking, Date & Action Buttons (Always strictly inside the box) */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/50">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono font-bold text-sm text-foreground group-hover:text-primary transition-colors">
                            {order.orderNumber}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${cfg.badge}`}
                          >
                            <StatusIcon size={12} strokeWidth={2.5} />
                            <span>{cfg.label}</span>
                          </span>
                          {order.trackingNumber && (
                            <span className="text-[11px] font-mono text-muted-foreground bg-muted/80 px-2 py-0.5 rounded-md flex items-center gap-1">
                              <Truck size={11} />
                              <span>{order.trackingNumber}</span>
                            </span>
                          )}
                          <span className="text-xs text-muted-foreground">
                            • Placed on {new Date(order.placedAt).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                        </div>

                        {/* Top-Right Action Buttons (wrap onto their own line on small screens) */}
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto" onClick={(e) => e.stopPropagation()}>
                          {order.orderStatus === 'DELIVERED' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 rounded-xl">
                              <CheckCircle2 size={14} /> Completed
                            </span>
                          ) : order.orderStatus === 'CANCELLED' ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-1.5 rounded-xl">
                                <XCircle size={14} /> Cancelled
                              </span>
                              {['REFUND_PROCESSING', 'PAID', 'PARTIALLY_REFUNDED'].includes(String(order.paymentStatus)) && (
                                <Button
                                  size="sm"
                                  onClick={() => handleOpenOrderRefund(order)}
                                  className="bg-purple-600 hover:bg-purple-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                                >
                                  <CreditCard size={13} className="mr-1.5" />
                                  <span>Process Refund</span>
                                </Button>
                              )}
                              {order.paymentStatus === 'REFUNDED' && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 px-2.5 py-1 rounded-xl">
                                  <Check size={12} /> Refunded
                                </span>
                              )}
                            </div>
                          ) : order.orderStatus === 'RETURNED' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 rounded-xl">
                              <RotateCcw size={14} /> Returned
                            </span>
                          ) : nextStage ? (
                            <Button
                              size="sm"
                              disabled={isUpdating}
                              onClick={() => advanceOrder(order.id, order.orderStatus)}
                              className={`text-white text-xs font-bold h-8 px-3.5 rounded-xl shadow-2xs ${nextStage.color}`}
                            >
                              <span>{nextStage.label}</span>
                              <ArrowRight size={13} className="ml-1" />
                            </Button>
                          ) : null}

                          {order.trackingNumber ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isUpdating}
                              onClick={() => handleSyncCourierStatus(order.id)}
                              className="h-8 px-2.5 text-[11px] font-semibold rounded-xl text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title="Sync live status from Shiprocket"
                            >
                              <RefreshCw size={12} className={isUpdating ? "animate-spin mr-1" : "mr-1"} />
                              <span className="hidden sm:inline">Sync</span>
                            </Button>
                          ) : order.shiprocketShipmentId && order.orderStatus !== 'CANCELLED' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isUpdating}
                              onClick={() => handleSyncCourierStatus(order.id)}
                              className="h-8 px-2.5 text-[11px] font-semibold rounded-xl text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                              title="Assign courier and generate AWB in Shiprocket"
                            >
                              <RefreshCw size={12} className={isUpdating ? "animate-spin mr-1" : "mr-1"} />
                              <span>Assign AWB</span>
                            </Button>
                          ) : order.orderStatus === 'CONFIRMED' && !order.shiprocketOrderId ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isUpdating}
                              onClick={() => advanceOrder(order.id, 'PLACED')}
                              className="h-8 px-2.5 text-[11px] font-semibold rounded-xl text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                              title="Retry booking order in Shiprocket"
                            >
                              <RefreshCw size={12} className={isUpdating ? "animate-spin mr-1" : "mr-1"} />
                              <span>Retry Shiprocket</span>
                            </Button>
                          ) : null}

                          {/* Shipping Label is only printable once courier is booked (not PLACED or CANCELLED) */}
                          {order.orderStatus !== 'PLACED' && order.orderStatus !== 'CANCELLED' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handlePrintLabel(order.id, order.labelUrl)}
                              className="h-8 px-2.5 text-[11px] font-semibold rounded-xl text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/40"
                              title="Print Courier Shipping Label"
                            >
                              <Printer size={12} className="mr-1" />
                              <span className="hidden sm:inline">Label</span>
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handlePrintInvoice(order.id, order.invoiceUrl)}
                            className="h-8 px-2.5 text-[11px] font-semibold rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                            title="Print / Download Tax Invoice"
                          >
                            <FileText size={12} className="mr-1" />
                            <span className="hidden sm:inline">Invoice</span>
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedOrder(order)}
                            className="h-8 px-3 text-xs font-semibold rounded-xl hover:bg-muted"
                          >
                            <Eye size={13} className="mr-1.5" />
                            <span>Details</span>
                          </Button>
                        </div>
                      </div>

                      {/* Main Card Content: Customer Info, Products Preview, and Financials */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                        {/* 1. Customer Details (4 cols) */}
                        <div className="md:col-span-4 flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary font-black text-xs flex items-center justify-center shrink-0 border border-primary/20">
                            {initials}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-foreground truncate">{customerName}</div>
                            <div className="text-xs text-muted-foreground truncate">{customerContact}</div>
                            <div className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                              <MapPin size={11} className="shrink-0 text-muted-foreground/70" />
                              <span className="truncate">
                                {order.shippingAddress?.city || 'City'}, {order.shippingAddress?.state || 'State'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* 2. Products Snapshot (5 cols) */}
                        <div className="md:col-span-5 flex items-center gap-3 border-t md:border-t-0 md:border-l md:pl-4 pt-3 md:pt-0">
                          <div className="w-12 h-12 rounded-xl border bg-muted/40 overflow-hidden shrink-0 shadow-2xs flex items-center justify-center">
                            {order.items?.[0]?.imageUrl ? (
                              <img
                                src={order.items[0].imageUrl}
                                alt={order.items[0].productName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ImageIcon size={18} className="text-muted-foreground/40" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              className="text-xs font-bold text-foreground truncate"
                              title={order.items?.[0]?.productName}
                            >
                              {order.items?.[0]?.productName || 'Catalog Product'}
                            </div>
                            <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[10px]">
                              {order.items?.[0]?.size && (
                                <span className="bg-muted px-1.5 py-0.5 rounded font-semibold text-muted-foreground">
                                  Size: {order.items[0].size}
                                </span>
                              )}
                              {order.items?.[0]?.color && (
                                <span className="bg-muted px-1.5 py-0.5 rounded font-semibold text-muted-foreground truncate max-w-[100px]">
                                  {order.items[0].color}
                                </span>
                              )}
                              <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold">
                                {totalItemCount} {totalItemCount === 1 ? 'item' : 'items'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* 3. Financial Summary & Payment (3 cols, aligned right) */}
                        <div className="md:col-span-3 border-t md:border-t-0 md:border-l md:pl-4 pt-3 md:pt-0 flex md:flex-col justify-between items-center md:items-end">
                          <div className="text-left md:text-right">
                            <span className="text-[11px] text-muted-foreground block md:mb-0.5">Total Amount</span>
                            <div className="font-black text-lg text-foreground tracking-tight">
                              ₹{order.totalAmount?.toLocaleString('en-IN')}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 text-[11px]">
                            <span className="text-muted-foreground font-semibold uppercase">
                              {order.paymentMethod || 'COD'}
                            </span>
                            <span>•</span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${payCfg.badge}`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  order.paymentStatus === 'PAID'
                                    ? 'bg-emerald-500'
                                    : order.paymentStatus === 'REFUNDED'
                                    ? 'bg-purple-500'
                                    : order.paymentStatus === 'FAILED'
                                    ? 'bg-rose-500'
                                    : 'bg-amber-500'
                                }`}
                              />
                              {payCfg.label}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Table Pagination */}
              <Pagination
                currentPage={orderPage}
                totalPages={totalOrderPages}
                totalItems={filteredOrders.length}
                itemsPerPage={orderItemsPerPage}
                onPageChange={setOrderPage}
                onItemsPerPageChange={setOrderItemsPerPage}
                itemsPerPageOptions={[10, 25, 50, 100]}
              />
            </div>
          )}
        </div>
      ) : (
        /* RETURNS & REFUNDS TAB CONTENT */
        <div className="space-y-6">
          {/* Summary Metric Cards for Returns */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <RotateCcw size={13} className="text-primary" /> Total Returns
              </span>
              <div className="text-xl font-black mt-1 text-foreground">{returnStats.total}</div>
            </div>

            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <Clock size={13} className="text-amber-500" /> Action Required
              </span>
              <div className="text-xl font-black mt-1 text-amber-500">{returnStats.requested}</div>
            </div>

            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <Truck size={13} className="text-indigo-500" /> In Transit
              </span>
              <div className="text-xl font-black mt-1 text-indigo-500">{returnStats.inTransit}</div>
            </div>

            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-violet-500" /> Quality Check
              </span>
              <div className="text-xl font-black mt-1 text-violet-500">{returnStats.needsInspection}</div>
            </div>

            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <CreditCard size={13} className="text-purple-500" /> Ready for Refund
              </span>
              <div className="text-xl font-black mt-1 text-purple-500">{returnStats.readyForRefund}</div>
            </div>

            <div className="bg-card border rounded-2xl p-4 shadow-2xs">
              <span className="text-[11px] text-muted-foreground font-semibold flex items-center gap-1.5">
                <CheckCircle2 size={13} className="text-emerald-500" /> Total Refunded
              </span>
              <div className="text-xl font-black mt-1 text-emerald-500">
                ₹{returnStats.totalRefundedAmt.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {/* Top Controls Bar: Search, Filters & View Toggle */}
          <div className="bg-card border rounded-2xl p-4 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="relative flex-1 md:max-w-lg">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search return #, order #, customer, courier, tracking..."
                  value={returnSearchQuery}
                  onChange={(e) => {
                    setReturnSearchQuery(e.target.value);
                    setReturnPage(1);
                  }}
                  className="pl-9 h-10 bg-background text-sm"
                />
                {returnSearchQuery && (
                  <button
                    onClick={() => setReturnSearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {/* Reason Filter */}
                <select
                  value={returnReasonFilter}
                  onChange={(e) => {
                    setReturnReasonFilter(e.target.value);
                    setReturnPage(1);
                  }}
                  className="h-10 flex-1 sm:flex-none min-w-[150px] text-xs font-semibold border rounded-lg px-3 bg-background text-foreground"
                >
                  <option value="all">All Return Reasons</option>
                  <option value="WRONG_SIZE">Wrong Size / Fit Issue</option>
                  <option value="WRONG_PRODUCT">Incorrect Item Received</option>
                  <option value="DAMAGED">Damaged in Transit</option>
                  <option value="DEFECTIVE">Defective / Quality Issue</option>
                  <option value="NOT_AS_EXPECTED">Not as Expected</option>
                  <option value="CHANGED_MIND">Changed Mind</option>
                  <option value="OTHER">Other Reason</option>
                </select>

                {/* Inspection Filter */}
                <select
                  value={returnInspectionFilter}
                  onChange={(e) => {
                    setReturnInspectionFilter(e.target.value);
                    setReturnPage(1);
                  }}
                  className="h-10 flex-1 sm:flex-none min-w-[150px] text-xs font-semibold border rounded-lg px-3 bg-background text-foreground"
                >
                  <option value="all">All Inspection States</option>
                  <option value="RESELLABLE">Passed (Resellable)</option>
                  <option value="DAMAGED">Failed (Damaged)</option>
                  <option value="PENDING">Pending Inspection</option>
                </select>

                {/* View Mode Toggle: Cards vs Table */}
                <div className="flex items-center border rounded-lg p-0.5 bg-muted/40">
                  <button
                    type="button"
                    onClick={() => setReturnViewMode('cards')}
                    className={`p-1.5 rounded-md transition-all ${
                      returnViewMode === 'cards'
                        ? 'bg-background shadow-xs text-foreground font-bold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                    title="Card View (Like Orders)"
                  >
                    <LayoutGrid size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setReturnViewMode('table')}
                    className={`p-1.5 rounded-md transition-all ${
                      returnViewMode === 'table'
                        ? 'bg-background shadow-xs text-foreground font-bold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                    title="Dense Table View"
                  >
                    <List size={15} />
                  </button>
                </div>

                {(returnStatusFilter !== 'all' ||
                  returnReasonFilter !== 'all' ||
                  returnInspectionFilter !== 'all' ||
                  returnSearchQuery) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setReturnStatusFilter('all');
                      setReturnReasonFilter('all');
                      setReturnInspectionFilter('all');
                      setReturnSearchQuery('');
                      setReturnPage(1);
                    }}
                    className="h-10 text-xs text-muted-foreground hover:text-foreground font-medium"
                  >
                    Reset
                  </Button>
                )}
              </div>
            </div>

            {/* Bottom Bar: Status Badges Carousel / Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-1 no-scrollbar text-xs">
              <button
                onClick={() => {
                  setReturnStatusFilter('all');
                  setReturnPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                  returnStatusFilter === 'all'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <span>All Returns</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/10 dark:bg-white/15">
                  {returns.length}
                </span>
              </button>

              {[
                { key: 'REQUESTED', label: 'Requested' },
                { key: 'APPROVED', label: 'Awaiting Shipment' },
                { key: 'PICKUP_SCHEDULED', label: 'Pickup Scheduled' },
                { key: 'PICKED_UP', label: 'Picked Up' },
                { key: 'RETURN_SHIPPED', label: 'Shipped' },
                { key: 'RECEIVED', label: 'Received' },
                { key: 'INSPECTED', label: 'Inspected' },
                { key: 'REFUND_PENDING', label: 'Refund Pending' },
                { key: 'REFUNDED', label: 'Refunded' },
                { key: 'REJECTED', label: 'Rejected' },
              ].map(({ key, label }) => {
                const count = returnStatusCounts[key] || 0;
                const isSelected = returnStatusFilter === key;

                return (
                  <button
                    key={key}
                    onClick={() => {
                      setReturnStatusFilter(key);
                      setReturnPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-xs'
                        : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                        isSelected
                          ? 'bg-black/15 dark:bg-white/20'
                          : 'bg-background text-muted-foreground border'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Returns Presentation (Loading / Empty / Cards / Table) */}
          {loadingReturns ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="bg-card border rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/50">
                    <div className="flex items-center gap-2.5">
                      <div className="h-5 w-24 bg-muted rounded-md" />
                      <div className="h-5 w-20 bg-muted rounded-full" />
                      <div className="h-4 w-32 bg-muted rounded-md" />
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-24 bg-muted rounded-xl" />
                      <div className="h-8 w-20 bg-muted rounded-xl" />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-8 gap-y-4">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 bg-muted rounded-full" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-32 bg-muted rounded-md" />
                        <div className="h-3 w-40 bg-muted rounded-md" />
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 bg-muted rounded-xl" />
                      <div className="space-y-1.5">
                        <div className="h-4 w-28 bg-muted rounded-md" />
                        <div className="h-3 w-20 bg-muted rounded-md" />
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 ml-auto">
                      <div className="h-6 w-24 bg-muted rounded-md" />
                      <div className="h-4 w-16 bg-muted rounded-md" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : filteredReturns.length === 0 ? (
            <div className="border rounded-2xl bg-card p-16 text-center max-w-lg mx-auto shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-muted flex items-center justify-center mx-auto mb-4 text-muted-foreground">
                <RotateCcw size={28} />
              </div>
              <h3 className="text-lg font-bold">No return requests found</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
                {returnSearchQuery || returnStatusFilter !== 'all' || returnReasonFilter !== 'all' || returnInspectionFilter !== 'all'
                  ? 'No return records match your active search or filter criteria.'
                  : 'There are currently no customer return requests in the system.'}
              </p>
              {(returnSearchQuery || returnStatusFilter !== 'all' || returnReasonFilter !== 'all' || returnInspectionFilter !== 'all') && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setReturnStatusFilter('all');
                    setReturnReasonFilter('all');
                    setReturnInspectionFilter('all');
                    setReturnSearchQuery('');
                    setReturnPage(1);
                  }}
                  className="mt-4 font-semibold text-xs rounded-xl"
                >
                  Clear All Filters
                </Button>
              )}
            </div>
          ) : returnViewMode === 'cards' ? (
            /* CARD ROW VIEW (Identical to Orders Page Design!) */
            <div className="space-y-4">
              <div className="space-y-3">
                {paginatedReturns.map((ret) => {
                  const cfg = RET_STATUS_CONFIG[ret.status] || RET_STATUS_CONFIG.REQUESTED;
                  const StatusIcon = cfg.icon;

                  const linkedOrder = orders.find(
                    (o) => o.id === ret.orderId || o.orderNumber === ret.orderId
                  );
                  const linkedItem =
                    linkedOrder?.items?.find(
                      (it) =>
                        it.variantId === ret.orderItemId ||
                        (it as any).id === ret.orderItemId ||
                        it.productId === ret.orderItemId
                    ) || linkedOrder?.items?.[0];

                  const customerName =
                    linkedOrder?.customer?.fullName || linkedOrder?.shippingAddress?.fullName || 'Customer';
                  const customerContact =
                    linkedOrder?.customer?.email || linkedOrder?.shippingAddress?.phone || ret.userId;
                  const customerCity = linkedOrder?.shippingAddress?.city;
                  const customerState = linkedOrder?.shippingAddress?.state;

                  const initials =
                    customerName
                      .trim()
                      .split(' ')
                      .map((n) => n[0])
                      .slice(0, 2)
                      .join('')
                      .toUpperCase() || 'CU';

                  const unitPrice = linkedItem?.unitPrice || 0;
                  const refundAmount =
                    ret.refundAmount || (unitPrice > 0 ? unitPrice * ret.quantity : 0);

                  const isHighlighted =
                    (returnIdParam &&
                      (ret.id.toLowerCase() === returnIdParam.toLowerCase() ||
                        ret.id.toLowerCase().startsWith(returnIdParam.toLowerCase()))) ||
                    (orderIdParam &&
                      (ret.orderId.toLowerCase() === orderIdParam.replace(/^#/, '').toLowerCase() ||
                        ret.orderId.toLowerCase().includes(orderIdParam.replace(/^#/, '').toLowerCase())));

                  return (
                    <div
                      key={ret.id}
                      id={`return-row-${ret.id}`}
                      onClick={() => setSelectedReturn(ret)}
                      className={`bg-card border rounded-2xl p-4 sm:p-5 hover:border-primary/50 hover:shadow-xs transition-all cursor-pointer group space-y-4 min-w-0 ${
                        isHighlighted ? 'border-primary/60 ring-2 ring-primary/20' : ''
                      }`}
                    >
                      {/* Top Header Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/50">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono font-bold text-sm text-foreground group-hover:text-primary transition-colors flex items-center gap-1.5">
                            <RotateCcw size={14} className="text-primary" />
                            <span>Return #{ret.id.substring(0, 8)}</span>
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (linkedOrder) {
                                setSelectedOrder(linkedOrder);
                              }
                            }}
                            className="text-xs font-mono font-bold text-muted-foreground bg-muted/80 hover:text-foreground hover:bg-muted px-2.5 py-0.5 rounded-md flex items-center gap-1 transition-colors"
                            title="View original order"
                          >
                            <ShoppingBag size={11} />
                            <span>Order #{linkedOrder?.orderNumber || ret.orderId.substring(0, 8)}</span>
                          </button>

                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${cfg.badge}`}
                          >
                            <StatusIcon size={12} strokeWidth={2.5} />
                            <span>{cfg.label}</span>
                          </span>

                          {ret.courierTrackingNumber && (
                            <span className="text-[11px] font-mono text-muted-foreground bg-muted/80 px-2 py-0.5 rounded-md flex items-center gap-1">
                              <Truck size={11} />
                              <span>
                                {ret.courierName ? `${ret.courierName}: ` : ''}
                                {ret.courierTrackingNumber}
                              </span>
                            </span>
                          )}

                          <span className="text-xs text-muted-foreground">
                            • Requested on{' '}
                            {new Date(ret.createdAt).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                        </div>

                        {/* Top-Right Action Buttons (wrap onto their own line on small screens) */}
                        <div
                          className="flex flex-wrap items-center gap-2 w-full sm:w-auto"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {ret.status === 'REQUESTED' && (
                            <>
                              <Button
                                size="sm"
                                disabled={isUpdating}
                                onClick={() => handleApproveReturn(ret.id)}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                              >
                                <Check size={13} className="mr-1.5" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isUpdating}
                                onClick={() => handleRejectReturn(ret.id)}
                                className="text-rose-600 border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold h-8 px-3 text-xs rounded-xl"
                              >
                                Reject
                              </Button>
                            </>
                          )}

                          {ret.status === 'APPROVED' && (
                            <Button
                              size="sm"
                              disabled={isUpdating}
                              onClick={() => handleOpenSchedulePickup(ret)}
                              className="bg-blue-600 hover:bg-blue-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                            >
                              <Truck size={13} className="mr-1.5" />
                              Schedule Pickup
                            </Button>
                          )}

                          {(ret.status === 'RETURN_SHIPPED' ||
                            ret.status === 'PICKUP_SCHEDULED' ||
                            ret.status === 'PICKED_UP') && (
                            <Button
                              size="sm"
                              disabled={isUpdating}
                              onClick={() => handleReceiveReturn(ret.id)}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                            >
                              <Package size={13} className="mr-1.5" />
                              Mark Received
                            </Button>
                          )}

                          {ret.status === 'RECEIVED' && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="sm"
                                disabled={isUpdating}
                                onClick={() => handleInspectReturn(ret.id, 'RESELLABLE')}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                              >
                                <CheckCircle2 size={13} className="mr-1.5" />
                                Pass (Resellable)
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isUpdating}
                                onClick={() => handleInspectReturn(ret.id, 'DAMAGED')}
                                className="text-rose-600 border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold h-8 px-3 text-xs rounded-xl"
                              >
                                Fail (Damaged)
                              </Button>
                            </div>
                          )}

                          {(ret.status === 'INSPECTED' || ret.status === 'REFUND_PENDING') && (
                            <Button
                              size="sm"
                              disabled={isUpdating}
                              onClick={() => handleOpenProcessRefund(ret)}
                              className="bg-purple-600 hover:bg-purple-700 text-white font-bold h-8 px-3 text-xs rounded-xl shadow-2xs"
                            >
                              <CreditCard size={13} className="mr-1.5" />
                              Issue Refund
                            </Button>
                          )}

                          {ret.status === 'REFUNDED' && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-xl">
                              <CheckCircle2 size={14} /> Refunded ₹{refundAmount}
                            </span>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedReturn(ret)}
                            className="h-8 px-3 text-xs font-semibold rounded-xl hover:bg-muted"
                          >
                            <Eye size={13} className="mr-1.5" />
                            <span>Details</span>
                          </Button>
                        </div>
                      </div>

                      {/* Main Card Content: Customer Info, Product Snapshot, and Financials */}
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                        {/* 1. Customer Details (4 cols) */}
                        <div className="md:col-span-4 flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary font-black text-xs flex items-center justify-center shrink-0 border border-primary/20">
                            {initials}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-sm text-foreground truncate">
                              {customerName}
                            </div>
                            <div className="text-xs text-muted-foreground truncate">
                              {customerContact}
                            </div>
                            {customerCity && (
                              <div className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                <MapPin size={11} className="shrink-0 text-muted-foreground/70" />
                                <span className="truncate">
                                  {customerCity}
                                  {customerState ? `, ${customerState}` : ''}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 2. Product Snapshot & Return Reason (5 cols) */}
                        <div className="md:col-span-5 flex items-start gap-3 border-t md:border-t-0 md:border-l md:pl-4 pt-3 md:pt-0">
                          <div className="w-12 h-12 rounded-xl border bg-muted/40 overflow-hidden shrink-0 shadow-2xs flex items-center justify-center">
                            {linkedItem?.imageUrl ? (
                              <img
                                src={linkedItem.imageUrl}
                                alt={linkedItem.productName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ImageIcon size={18} className="text-muted-foreground/40" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div
                              className="text-xs font-bold text-foreground truncate"
                              title={linkedItem?.productName}
                            >
                              {linkedItem?.productName || 'Catalog Product'}
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                              {linkedItem?.size && (
                                <span className="bg-muted px-1.5 py-0.5 rounded font-semibold text-muted-foreground">
                                  Size: {linkedItem.size}
                                </span>
                              )}
                              {linkedItem?.color && (
                                <span className="bg-muted px-1.5 py-0.5 rounded font-semibold text-muted-foreground truncate max-w-[90px]">
                                  {linkedItem.color}
                                </span>
                              )}
                              <span className="bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold">
                                Return Qty: {ret.quantity}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] pt-0.5">
                              <span className="font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 text-[10px]">
                                {RETURN_REASON_MAP[ret.reason] || ret.reason}
                              </span>

                              {ret.images && ret.images.length > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPreviewPhotos(ret.images!);
                                  }}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-muted-foreground hover:text-foreground bg-muted hover:bg-muted/80 px-2 py-0.5 rounded border transition-colors"
                                >
                                  <ImageIcon size={11} className="text-primary" />
                                  <span>{ret.images.length} Photos</span>
                                </button>
                              )}
                            </div>

                            {ret.customerNote && (
                              <p className="text-[10px] text-muted-foreground italic truncate">
                                "{ret.customerNote}"
                              </p>
                            )}
                          </div>
                        </div>

                        {/* 3. Logistics, Inspection & Financials (3 cols) */}
                        <div className="md:col-span-3 border-t md:border-t-0 md:border-l md:pl-4 pt-3 md:pt-0 flex md:flex-col justify-between items-center md:items-end space-y-1">
                          <div className="text-left md:text-right">
                            <span className="text-[11px] text-muted-foreground block">
                              Refund Eligible
                            </span>
                            <div className="font-black text-lg text-foreground tracking-tight">
                              ₹{refundAmount.toLocaleString('en-IN')}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {ret.inspectionResult ? (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  ret.inspectionResult === 'RESELLABLE'
                                    ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                                    : 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                                }`}
                              >
                                {ret.inspectionResult}
                              </span>
                            ) : (
                              <span className="text-[10px] text-muted-foreground bg-muted px-2 py-0.5 rounded">
                                Pending Check
                              </span>
                            )}

                            {ret.refundBankDetails?.accountNumber && (
                              <span className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                A/C: ••••{ret.refundBankDetails.accountNumber.slice(-4)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination */}
              <Pagination
                currentPage={returnPage}
                totalPages={totalReturnPages}
                totalItems={filteredReturns.length}
                itemsPerPage={returnItemsPerPage}
                onPageChange={setReturnPage}
                onItemsPerPageChange={setReturnItemsPerPage}
                itemsPerPageOptions={[10, 25, 50, 100]}
              />
            </div>
          ) : (
            /* DENSE TABLE VIEW (Upgraded Modern Dark-Mode Table!) */
            <div className="space-y-4">
              <div className="border rounded-2xl bg-card overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table data-mobile-stack className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] text-muted-foreground uppercase font-bold tracking-wider">
                        <th className="p-4">Return ID</th>
                        <th className="p-4">Order Ref</th>
                        <th className="p-4">Customer</th>
                        <th className="p-4">Item & Reason</th>
                        <th className="p-4">Photos</th>
                        <th className="p-4">Status</th>
                        <th className="p-4">Inspection</th>
                        <th className="p-4">Refund</th>
                        <th className="p-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {paginatedReturns.map((ret) => {
                        const cfg = RET_STATUS_CONFIG[ret.status] || RET_STATUS_CONFIG.REQUESTED;
                        const linkedOrder = orders.find(
                          (o) => o.id === ret.orderId || o.orderNumber === ret.orderId
                        );
                        const linkedItem =
                          linkedOrder?.items?.find(
                            (it) =>
                              it.variantId === ret.orderItemId ||
                              (it as any).id === ret.orderItemId ||
                              it.productId === ret.orderItemId
                          ) || linkedOrder?.items?.[0];

                        const customerName =
                          linkedOrder?.customer?.fullName || linkedOrder?.shippingAddress?.fullName || 'Customer';
                        const unitPrice = linkedItem?.unitPrice || 0;
                        const refundAmount =
                          ret.refundAmount || (unitPrice > 0 ? unitPrice * ret.quantity : 0);

                        return (
                          <tr
                            key={ret.id}
                            id={`return-row-${ret.id}`}
                            onClick={() => setSelectedReturn(ret)}
                            className="hover:bg-muted/30 transition-colors cursor-pointer text-xs group"
                          >
                            <td className="p-4 font-mono font-bold text-foreground group-hover:text-primary transition-colors">
                              #{ret.id.substring(0, 8)}
                            </td>
                            <td className="p-4 font-mono font-bold text-muted-foreground">
                              #{linkedOrder?.orderNumber || ret.orderId.substring(0, 8)}
                            </td>
                            <td className="p-4">
                              <div className="font-bold text-foreground truncate max-w-[120px]">
                                {customerName}
                              </div>
                              <div className="text-[10px] text-muted-foreground truncate max-w-[120px]">
                                {linkedOrder?.customer?.email || ret.userId.substring(0, 8)}
                              </div>
                            </td>
                            <td className="p-4">
                              <div className="font-bold text-foreground truncate max-w-[160px]">
                                {linkedItem?.productName || 'Catalog Product'}
                              </div>
                              <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                                {RETURN_REASON_MAP[ret.reason] || ret.reason} (Qty: {ret.quantity})
                              </div>
                            </td>
                            <td className="p-4" onClick={(e) => e.stopPropagation()}>
                              {ret.images && ret.images.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setPreviewPhotos(ret.images!)}
                                  className="flex items-center gap-1 px-2.5 py-1 bg-muted hover:bg-muted/80 rounded-lg border text-xs font-semibold transition-colors"
                                >
                                  <ImageIcon size={13} className="text-primary" />
                                  <span>{ret.images.length}</span>
                                </button>
                              ) : (
                                <span className="text-muted-foreground italic text-[11px]">-</span>
                              )}
                            </td>
                            <td className="p-4">
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold border ${cfg.badge}`}
                              >
                                {cfg.label}
                              </span>
                            </td>
                            <td className="p-4">
                              {ret.inspectionResult ? (
                                <span
                                  className={`font-bold text-[11px] ${
                                    ret.inspectionResult === 'RESELLABLE'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {ret.inspectionResult}
                                </span>
                              ) : (
                                <span className="text-muted-foreground italic text-[11px]">
                                  Pending
                                </span>
                              )}
                            </td>
                            <td className="p-4">
                              <div className="font-bold text-foreground">₹{refundAmount}</div>
                              {ret.refundTransactionId && (
                                <div className="text-[10px] text-muted-foreground font-mono truncate max-w-[90px]">
                                  {ret.refundTransactionId}
                                </div>
                              )}
                            </td>
                            <td className="p-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1.5">
                                {ret.status === 'REQUESTED' && (
                                  <>
                                    <Button
                                      size="sm"
                                      disabled={isUpdating}
                                      onClick={() => handleApproveReturn(ret.id)}
                                      className="bg-emerald-600 hover:bg-emerald-700 text-white h-7 text-xs font-semibold rounded-lg"
                                    >
                                      Approve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isUpdating}
                                      onClick={() => handleRejectReturn(ret.id)}
                                      className="text-rose-600 border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 h-7 text-xs font-semibold rounded-lg"
                                    >
                                      Reject
                                    </Button>
                                  </>
                                )}

                                {ret.status === 'APPROVED' && (
                                  <Button
                                    size="sm"
                                    disabled={isUpdating}
                                    onClick={() => handleOpenSchedulePickup(ret)}
                                    className="bg-blue-600 hover:bg-blue-700 text-white h-7 text-xs font-semibold rounded-lg"
                                  >
                                    Pickup
                                  </Button>
                                )}

                                {(ret.status === 'RETURN_SHIPPED' ||
                                  ret.status === 'PICKUP_SCHEDULED' ||
                                  ret.status === 'PICKED_UP') && (
                                  <Button
                                    size="sm"
                                    disabled={isUpdating}
                                    onClick={() => handleReceiveReturn(ret.id)}
                                    className="bg-indigo-600 hover:bg-indigo-700 text-white h-7 text-xs font-bold rounded-lg"
                                  >
                                    Receive
                                  </Button>
                                )}

                                {ret.status === 'RECEIVED' && (
                                  <Button
                                    size="sm"
                                    disabled={isUpdating}
                                    onClick={() => handleInspectReturn(ret.id, 'RESELLABLE')}
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white h-7 text-xs font-semibold rounded-lg"
                                  >
                                    Pass
                                  </Button>
                                )}

                                {(ret.status === 'INSPECTED' || ret.status === 'REFUND_PENDING') && (
                                  <Button
                                    size="sm"
                                    disabled={isUpdating}
                                    onClick={() => handleOpenProcessRefund(ret)}
                                    className="bg-purple-600 hover:bg-purple-700 text-white h-7 text-xs font-bold rounded-lg"
                                  >
                                    Refund
                                  </Button>
                                )}

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setSelectedReturn(ret)}
                                  className="h-7 px-2 text-xs font-semibold rounded-lg"
                                >
                                  <Eye size={12} className="mr-1" />
                                  Details
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Table Pagination */}
              <Pagination
                currentPage={returnPage}
                totalPages={totalReturnPages}
                totalItems={filteredReturns.length}
                itemsPerPage={returnItemsPerPage}
                onPageChange={setReturnPage}
                onItemsPerPageChange={setReturnItemsPerPage}
                itemsPerPageOptions={[10, 25, 50, 100]}
              />
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* COMPREHENSIVE ORDER DETAILS DIALOG (Very good way!) */}
      {/* ========================================================================= */}
      <Dialog open={!!selectedOrder} onOpenChange={(val) => !val && handleCloseOrderModal()}>
        <DialogContent className="sm:max-w-4xl max-w-4xl max-h-[92vh] overflow-y-auto overflow-x-hidden p-0 rounded-2xl">
          {selectedOrder && (
            <div className="space-y-0">
              {/* Modal Top Header */}
              <div className="p-4 pr-12 sm:p-6 sm:pr-12 border-b bg-card">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-xl font-bold tracking-tight text-foreground">
                        Order #{selectedOrder.orderNumber}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                          STATUS_CONFIG[selectedOrder.orderStatus]?.badge || ''
                        }`}
                      >
                        {selectedOrder.orderStatus.replace(/_/g, ' ')}
                      </span>
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                          PAYMENT_STATUS_CONFIG[selectedOrder.paymentStatus]?.badge || ''
                        }`}
                      >
                        Payment: {selectedOrder.paymentStatus}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Calendar size={12} />
                        Placed on {new Date(selectedOrder.placedAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span>•</span>
                      <span className="break-all">Customer ID: {selectedOrder.customer?.id || selectedOrder.userId}</span>
                    </div>
                  </div>

                  {/* Direct Status Control Inside Modal Header */}
                  {selectedOrder.orderStatus === 'DELIVERED' ? (
                    <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 text-xs font-bold shadow-2xs">
                      <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Order Delivered • Completed (Locked)</span>
                    </div>
                  ) : selectedOrder.orderStatus === 'CANCELLED' ? (
                    <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 text-xs font-bold shadow-2xs">
                      <XCircle size={16} className="text-rose-600 dark:text-rose-400 shrink-0" />
                      <span>Order Cancelled (Locked)</span>
                    </div>
                  ) : selectedOrder.orderStatus === 'RETURNED' ? (
                    <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 text-xs font-bold shadow-2xs">
                      <RotateCcw size={16} className="text-zinc-500 shrink-0" />
                      <span>Order Returned (Locked)</span>
                    </div>
                  ) : selectedOrder.orderStatus === 'PLACED' ? (
                    <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 text-xs font-bold shadow-2xs">
                      <Clock size={16} className="text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>Awaiting Acceptance & Shiprocket Booking</span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-400 text-xs font-bold shadow-2xs">
                      <Truck size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>Shiprocket Automated Tracking</span>
                      {selectedOrder.trackingNumber && (
                        <span className="font-mono text-[11px] opacity-80 bg-blue-100 dark:bg-blue-900/60 px-1.5 py-0.5 rounded">
                          AWB: {selectedOrder.trackingNumber}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Visual Fulfillment Stepper Progress Bar */}
                <div className="mt-6 pt-5 border-t">
                  <div className="flex items-center justify-between relative">
                    {/* Stepper background line */}
                    <div className="absolute left-6 right-6 top-1/2 -translate-y-1/2 h-1 bg-muted -z-0" />

                    {FULFILLMENT_STEPS.map((step, idx) => {
                      const state = getStepState(step, selectedOrder.orderStatus);
                      const cfg = STATUS_CONFIG[step];
                      const StepIcon = cfg.icon;

                      return (
                        <div key={step} className="flex flex-col items-center relative z-10">
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center border-2 transition-all ${
                              state === 'completed'
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                                : state === 'current'
                                ? 'bg-primary border-primary text-primary-foreground ring-4 ring-primary/20 scale-105'
                                : 'bg-background border-muted-foreground/30 text-muted-foreground'
                            }`}
                          >
                            {state === 'completed' ? (
                              <Check size={16} strokeWidth={2.5} />
                            ) : (
                              <StepIcon size={16} />
                            )}
                          </div>
                          <span
                            className={`text-[11px] font-bold mt-2 text-center whitespace-nowrap hidden sm:block ${
                              state === 'current'
                                ? 'text-primary'
                                : state === 'completed'
                                ? 'text-foreground'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {cfg.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Cancelled Banner if applicable */}
                  {selectedOrder.orderStatus === 'CANCELLED' && (
                    <div className="mt-4 p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-center gap-2 text-xs">
                      <XCircle size={16} className="text-rose-600 shrink-0" />
                      <div>
                        <span className="font-bold">Order Cancelled:</span>{' '}
                        {selectedOrder.cancelledReason || 'No specific cancellation reason provided.'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Body: 2-Column Grid */}
              <div className="p-4 sm:p-6 space-y-6">
                {/* Special Delivery Note Alert if Customer Specified */}
                {selectedOrder.notes && (
                  <div className="p-4 bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 rounded-xl flex items-start gap-3 text-amber-900 dark:text-amber-300">
                    <MessageSquare className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider">Customer Delivery Note / Instructions</h4>
                      <p className="text-xs mt-0.5 italic font-medium">"{selectedOrder.notes}"</p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left Column: Product Items & Logistics (7 cols) */}
                  <div className="lg:col-span-7 space-y-6">
                    {/* Ordered Products Card */}
                    <div className="border rounded-2xl bg-card overflow-hidden shadow-xs">
                      <div className="p-4 bg-muted/30 border-b flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Package size={16} className="text-primary" />
                          <h3 className="font-bold text-sm">Ordered Products ({selectedOrder.items?.length || 0})</h3>
                        </div>
                        <span className="text-xs text-muted-foreground font-medium">
                          {selectedOrder.items?.reduce((a, b) => a + (b.quantity || 1), 0)} Total Units
                        </span>
                      </div>

                      <div className="divide-y divide-border/60">
                        {selectedOrder.items && selectedOrder.items.length > 0 ? (
                          selectedOrder.items.map((item, idx) => (
                            <div key={idx} className="p-4 flex items-start gap-3.5 hover:bg-muted/10 transition-colors">
                              {/* Product Image */}
                              <div className="w-16 h-16 rounded-xl border bg-muted/30 overflow-hidden shrink-0 flex items-center justify-center">
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt={item.productName}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <ImageIcon className="w-6 h-6 text-muted-foreground/50" />
                                )}
                              </div>

                              {/* Product Info */}
                              <div className="flex-1 min-w-0">
                                <h4 className="font-bold text-sm text-foreground line-clamp-1">
                                  {item.productName}
                                </h4>

                                <div className="flex items-center gap-2 mt-1 flex-wrap text-xs">
                                  {item.sku && (
                                    <span className="font-mono text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                      SKU: {item.sku}
                                    </span>
                                  )}
                                  {item.size && (
                                    <span className="font-semibold text-xs px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground">
                                      Size: {item.size}
                                    </span>
                                  )}
                                  {item.color && (
                                    <span className="font-semibold text-xs px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground flex items-center gap-1.5">
                                      <span
                                        className="w-2.5 h-2.5 rounded-full border border-black/20"
                                        style={{ backgroundColor: item.color.toLowerCase() }}
                                      />
                                      {item.color}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center justify-between mt-2.5">
                                  <div className="text-xs text-muted-foreground">
                                    <span className="font-semibold text-foreground">₹{item.unitPrice}</span> ×{' '}
                                    <span className="font-bold text-foreground">{item.quantity}</span>
                                  </div>
                                  <div className="font-bold text-sm text-foreground">
                                    ₹{item.subtotal?.toLocaleString('en-IN')}
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="p-8 text-center text-xs text-muted-foreground">
                            No product item details recorded for this order.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Complete Logistics & Shiprocket Tracking Card */}
                    <div className="border rounded-2xl bg-card p-4 shadow-xs space-y-3">
                      <div className="flex items-center justify-between border-b pb-3">
                        <div className="flex items-center gap-2">
                          <Truck size={16} className="text-primary" />
                          <h3 className="font-bold text-sm">Shiprocket Courier & Logistics</h3>
                        </div>
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400 border border-blue-200 dark:border-blue-900">
                          {selectedOrder.deliveryPartnerId || (selectedOrder.trackingNumber ? 'Shiprocket Partner' : 'Awaiting Booking')}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        <div>
                          <span className="text-muted-foreground block text-[11px]">Airway Bill (AWB) / Tracking</span>
                          <div className="flex items-center gap-1.5 mt-0.5 font-mono font-bold text-foreground">
                            <span>{selectedOrder.trackingNumber || 'Pending Courier Assignment'}</span>
                            {selectedOrder.trackingNumber ? (
                              <>
                                <button
                                  onClick={() => {
                                    navigator.clipboard.writeText(selectedOrder.trackingNumber!);
                                    toast.success('Tracking number copied to clipboard');
                                  }}
                                  className="text-muted-foreground hover:text-foreground p-0.5"
                                  title="Copy AWB"
                                >
                                  <Copy size={12} />
                                </button>
                                <a
                                  href={`https://shiprocket.co/tracking/${selectedOrder.trackingNumber}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-primary hover:underline p-0.5"
                                  title="Track on Shiprocket Website"
                                >
                                  <ExternalLink size={12} />
                                </a>
                              </>
                            ) : selectedOrder.shiprocketShipmentId ? (
                              <button
                                onClick={() => handleSyncCourierStatus(selectedOrder.id)}
                                disabled={isUpdating}
                                className="ml-2 text-[10px] font-sans font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 rounded shadow-xs inline-flex items-center gap-1 cursor-pointer"
                                title="Attempt AWB Generation with Shiprocket"
                              >
                                <RefreshCw size={10} className={isUpdating ? "animate-spin" : ""} />
                                <span>Assign AWB</span>
                              </button>
                            ) : selectedOrder.orderStatus === 'CONFIRMED' && !selectedOrder.shiprocketOrderId ? (
                              <button
                                onClick={() => advanceOrder(selectedOrder.id, 'PLACED')}
                                disabled={isUpdating}
                                className="ml-2 text-[10px] font-sans font-semibold bg-amber-600 hover:bg-amber-700 text-white px-2 py-0.5 rounded shadow-xs inline-flex items-center gap-1 cursor-pointer"
                                title="Retry booking order in Shiprocket"
                              >
                                <RefreshCw size={10} className={isUpdating ? "animate-spin" : ""} />
                                <span>Retry Shiprocket</span>
                              </button>
                            ) : null}
                          </div>
                          {!selectedOrder.trackingNumber && selectedOrder.shiprocketShipmentId && (
                            <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1 font-sans font-normal">
                              Order is booked in Shiprocket (#{selectedOrder.shiprocketOrderId}). Shiprocket requires minimum ₹100 wallet recharge to assign courier AWB. Once recharged, click <strong>Assign AWB</strong>.
                            </p>
                          )}
                        </div>

                        <div>
                          <span className="text-muted-foreground block text-[11px]">Shiprocket Identifiers</span>
                          <div className="text-foreground mt-0.5 font-mono text-[11px]">
                            {selectedOrder.shiprocketOrderId ? (
                              <span>Order: #{selectedOrder.shiprocketOrderId}</span>
                            ) : (
                              <span className="text-muted-foreground">Order Ref: #{selectedOrder.orderNumber}</span>
                            )}
                            {selectedOrder.shiprocketShipmentId && (
                              <span className="text-muted-foreground block text-[10px]">Shipment ID: #{selectedOrder.shiprocketShipmentId}</span>
                            )}
                          </div>
                        </div>

                        <div>
                          <span className="text-muted-foreground block text-[11px]">Dispatch Timeline</span>
                          <span className="font-semibold text-foreground mt-0.5 block">
                            {selectedOrder.shippedAt
                              ? `Shipped on ${new Date(selectedOrder.shippedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                              : selectedOrder.confirmedAt
                              ? `Booked on ${new Date(selectedOrder.confirmedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                              : 'Pending Courier Handover'}
                          </span>
                        </div>

                        <div>
                          <span className="text-muted-foreground block text-[11px]">Logistics Documents</span>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            {selectedOrder.orderStatus !== 'PLACED' && selectedOrder.orderStatus !== 'CANCELLED' && (
                              <button
                                onClick={() => handlePrintLabel(selectedOrder.id, selectedOrder.labelUrl)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-600 hover:text-purple-700 bg-purple-50 dark:bg-purple-950/40 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800"
                              >
                                <Printer size={11} /> Label
                              </button>
                            )}
                            <button
                              onClick={() => handlePrintInvoice(selectedOrder.id, selectedOrder.invoiceUrl)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 hover:text-amber-700 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800"
                            >
                              <FileText size={11} /> Invoice
                            </button>
                            {selectedOrder.trackingNumber && (
                              <button
                                onClick={() => handleSyncCourierStatus(selectedOrder.id)}
                                disabled={isUpdating}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50 dark:bg-blue-950/40 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800"
                              >
                                <RefreshCw size={11} className={isUpdating ? "animate-spin" : ""} /> Sync
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Customer Details, Address, Financials (5 cols) */}
                  <div className="lg:col-span-5 space-y-6">
                    {/* Customer Information Card */}
                    <div className="border rounded-2xl bg-card p-4 shadow-xs space-y-3">
                      <div className="flex items-center gap-2 border-b pb-3">
                        <User size={16} className="text-primary" />
                        <h3 className="font-bold text-sm">Customer Profile</h3>
                      </div>

                      <div className="space-y-2 text-xs">
                        <div>
                          <span className="text-muted-foreground block text-[11px]">Full Name</span>
                          <span className="font-bold text-foreground text-sm">
                            {selectedOrder.customer?.fullName ||
                              selectedOrder.shippingAddress?.fullName ||
                              'Guest Customer'}
                          </span>
                        </div>

                        {(selectedOrder.customer?.email || selectedOrder.shippingAddress?.fullName) && (
                          <div>
                            <span className="text-muted-foreground block text-[11px]">Email Address</span>
                            <a
                              href={`mailto:${selectedOrder.customer?.email}`}
                              className="font-medium text-primary hover:underline flex items-center gap-1 mt-0.5"
                            >
                              <Mail size={12} />
                              <span>{selectedOrder.customer?.email || 'N/A (Checkout guest)'}</span>
                            </a>
                          </div>
                        )}

                        <div>
                          <span className="text-muted-foreground block text-[11px]">Contact Phone</span>
                          <a
                            href={`tel:${selectedOrder.customer?.phone || selectedOrder.shippingAddress?.phone}`}
                            className="font-medium text-foreground hover:text-primary flex items-center gap-1 mt-0.5"
                          >
                            <Phone size={12} />
                            <span>
                              {selectedOrder.customer?.phone ||
                                selectedOrder.shippingAddress?.phone ||
                                'No phone provided'}
                            </span>
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Delivery Address Card */}
                    <div className="border rounded-2xl bg-card p-4 shadow-xs space-y-3">
                      <div className="flex items-center gap-2 border-b pb-3">
                        <MapPin size={16} className="text-emerald-600" />
                        <h3 className="font-bold text-sm">Shipping Destination</h3>
                      </div>

                      <div className="text-xs space-y-1.5 text-foreground">
                        <div className="font-bold text-sm">
                          {selectedOrder.shippingAddress?.fullName || 'Recipient'}
                        </div>
                        <p className="text-muted-foreground leading-relaxed">
                          {selectedOrder.shippingAddress?.streetAddress}
                        </p>
                        {selectedOrder.shippingAddress?.landmark && (
                          <p className="text-muted-foreground">
                            <span className="font-semibold text-foreground">Landmark:</span>{' '}
                            {selectedOrder.shippingAddress.landmark}
                          </p>
                        )}
                        <p className="font-semibold">
                          {[
                            selectedOrder.shippingAddress?.city,
                            selectedOrder.shippingAddress?.state,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                          {selectedOrder.shippingAddress?.postalCode
                            ? ` - ${selectedOrder.shippingAddress.postalCode}`
                            : ''}
                        </p>
                        <p className="text-muted-foreground text-[11px]">
                          {selectedOrder.shippingAddress?.country || 'India'}
                        </p>
                      </div>
                    </div>

                    {/* Payment & Invoice Breakdown */}
                    <div className="border rounded-2xl bg-card p-4 shadow-xs space-y-3">
                      <div className="flex items-center justify-between border-b pb-3">
                        <div className="flex items-center gap-2">
                          <CreditCard size={16} className="text-purple-600" />
                          <h3 className="font-bold text-sm">Financial Summary</h3>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            PAYMENT_STATUS_CONFIG[selectedOrder.paymentStatus]?.badge || ''
                          }`}
                        >
                          {selectedOrder.paymentStatus}
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        <div className="flex justify-between text-muted-foreground">
                          <span>Payment Method</span>
                          <span className="font-bold text-foreground uppercase">
                            {selectedOrder.paymentMethod || 'COD'}
                          </span>
                        </div>

                        <div className="flex justify-between text-muted-foreground">
                          <span>Items Subtotal</span>
                          <span className="font-semibold text-foreground">
                            ₹{selectedOrder.subtotal?.toLocaleString('en-IN') || 0}
                          </span>
                        </div>

                        {selectedOrder.discount > 0 && (
                          <div className="flex justify-between text-emerald-600 font-semibold">
                            <span>Promotional Discount</span>
                            <span>-₹{selectedOrder.discount?.toLocaleString('en-IN')}</span>
                          </div>
                        )}

                        <div className="flex justify-between text-muted-foreground">
                          <span>Shipping & Handling</span>
                          <span className="font-semibold text-foreground">
                            {selectedOrder.shippingCharge
                              ? `₹${selectedOrder.shippingCharge}`
                              : 'FREE'}
                          </span>
                        </div>

                        {selectedOrder.tax > 0 && (
                          <div className="flex justify-between text-muted-foreground">
                            <span>Estimated Taxes (GST)</span>
                            <span className="font-semibold text-foreground">
                              ₹{selectedOrder.tax?.toLocaleString('en-IN')}
                            </span>
                          </div>
                        )}

                        <div className="pt-2 border-t flex justify-between items-baseline font-bold text-sm text-foreground">
                          <span>Grand Total</span>
                          <span className="text-lg text-primary font-black">
                            ₹{selectedOrder.totalAmount?.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Cancellation Refund Bank Details Card (If present) */}
                    {selectedOrder.cancellationBankDetails && (
                      <div className="border border-rose-200 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/30 rounded-2xl p-4 shadow-xs space-y-2 text-xs">
                        <div className="flex items-center gap-2 border-b border-rose-200/70 dark:border-rose-800/70 pb-2 text-rose-900 dark:text-rose-200 font-bold">
                          <CreditCard size={15} className="text-rose-700 dark:text-rose-400" />
                          <span>Cancellation Refund Bank Details</span>
                        </div>
                        <div className="space-y-1 text-foreground text-[11px]">
                          <p><span className="text-muted-foreground">Account Holder:</span> <strong>{selectedOrder.cancellationBankDetails.accountHolderName}</strong></p>
                          <p><span className="text-muted-foreground">Account Number:</span> <strong className="font-mono">{selectedOrder.cancellationBankDetails.accountNumber}</strong></p>
                          <p><span className="text-muted-foreground">IFSC Code:</span> <strong className="font-mono">{selectedOrder.cancellationBankDetails.ifscCode}</strong></p>
                          {selectedOrder.cancellationBankDetails.bankName && (
                            <p><span className="text-muted-foreground">Bank:</span> {selectedOrder.cancellationBankDetails.bankName}</p>
                          )}
                          <div className="pt-1 text-[10px] text-rose-700 dark:text-rose-300 font-semibold">
                            Reason: {selectedOrder.cancelledReason || 'Cancelled by customer'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Modal Footer with Actions */}
              <div className="p-4 md:p-6 border-t bg-muted/20 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div>
                  {selectedOrder.orderStatus !== 'CANCELLED' &&
                    selectedOrder.orderStatus !== 'DELIVERED' &&
                    selectedOrder.orderStatus !== 'RETURNED' && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isUpdating}
                        onClick={() => handleAdminCancel(selectedOrder.id)}
                        className="text-rose-600 border-rose-200 hover:bg-rose-50 text-xs font-semibold"
                      >
                        Cancel & Restock Order
                      </Button>
                    )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {selectedOrder.trackingNumber && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isUpdating}
                      onClick={() => handleSyncCourierStatus(selectedOrder.id)}
                      className="text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-xs font-semibold"
                      title="Sync latest live tracking scans from Shiprocket"
                    >
                      <RefreshCw size={13} className={isUpdating ? "animate-spin mr-1.5" : "mr-1.5"} />
                      <span>Sync Courier Status</span>
                    </Button>
                  )}

                  {selectedOrder.orderStatus !== 'PLACED' && selectedOrder.orderStatus !== 'CANCELLED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handlePrintLabel(selectedOrder.id, selectedOrder.labelUrl)}
                      className="text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-800 hover:bg-purple-50 dark:hover:bg-purple-950/40 text-xs font-semibold"
                      title="Print shipping label"
                    >
                      <Printer size={13} className="mr-1.5" />
                      <span>Shipping Label</span>
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handlePrintInvoice(selectedOrder.id, selectedOrder.invoiceUrl)}
                    className="text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-xs font-semibold"
                    title="Print Tax Invoice"
                  >
                    <FileText size={13} className="mr-1.5" />
                    <span>Tax Invoice</span>
                  </Button>

                  {(selectedOrder.orderStatus === 'CANCELLED' &&
                    ['REFUND_PROCESSING', 'PAID', 'PARTIALLY_REFUNDED'].includes(String(selectedOrder.paymentStatus))) ||
                    String(selectedOrder.paymentStatus) === 'REFUND_PROCESSING' ? (
                    <Button
                      size="sm"
                      onClick={() => handleOpenOrderRefund(selectedOrder)}
                      className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-2xs"
                    >
                      <CreditCard size={13} className="mr-1.5" />
                      <span>Process Refund</span>
                    </Button>
                  ) : null}

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleCloseOrderModal()}
                    className="text-xs font-semibold"
                  >
                    Close
                  </Button>

                  {getNextStageInfo(selectedOrder.orderStatus) && (
                    <Button
                      size="sm"
                      disabled={isUpdating}
                      onClick={() => advanceOrder(selectedOrder.id, selectedOrder.orderStatus)}
                      className={`text-white text-xs font-bold ${
                        getNextStageInfo(selectedOrder.orderStatus)!.color
                      }`}
                    >
                      <span>{getNextStageInfo(selectedOrder.orderStatus)!.label}</span>
                      <ArrowRight size={14} className="ml-1.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* SHIPMENT TRACKING MODAL */}
      {/* ========================================================================= */}
      <Dialog open={!!shippingOrder} onOpenChange={shippingGuard.guardOpenChange((val: boolean) => { if (!val) setShippingOrder(null); })}>
        <DialogContent className="sm:max-w-md max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-600" />
              <span>Enter Shipment Tracking Details</span>
            </DialogTitle>
            <DialogDescription>
              Assign logistics partner details and tracking number for Order{' '}
              <strong>{shippingOrder?.orderNumber}</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-3 text-xs">
            <div>
              <Label htmlFor="tracking" className="font-semibold text-xs">
                Airway Bill / Tracking Number *
              </Label>
              <Input
                id="tracking"
                placeholder="e.g. BLUEDART-9988221"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                className="mt-1.5 font-mono text-sm"
              />
            </div>
            <div>
              <Label htmlFor="partner" className="font-semibold text-xs">
                Logistics Partner / Courier
              </Label>
              <Input
                id="partner"
                value={deliveryPartner}
                onChange={(e) => setDeliveryPartner(e.target.value)}
                className="mt-1.5 text-sm"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => shippingGuard.requestClose(() => setShippingOrder(null))}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmShipment}
              disabled={isUpdating}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              {isUpdating ? 'Saving...' : 'Confirm & Mark Shipped'}
            </Button>
          </DialogFooter>
          {shippingGuard.prompt}
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* RETURNS PHOTO PREVIEW MODAL */}
      {/* ========================================================================= */}
      {previewPhotos && (
        <Dialog open={!!previewPhotos} onOpenChange={(val) => !val && setPreviewPhotos(null)}>
          <DialogContent className="sm:max-w-xl max-w-xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-primary" />
                <span>Customer Return Photos ({previewPhotos.length})</span>
              </DialogTitle>
              <DialogDescription>
                Attached item photos for physical condition verification.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-2 gap-3 py-3 max-h-[60vh] overflow-y-auto">
              {previewPhotos.map((src, idx) => (
                <div key={idx} className="border rounded-xl overflow-hidden bg-muted/30 aspect-square">
                  <img
                    src={src}
                    alt={`Return item photo ${idx + 1}`}
                    className="w-full h-full object-contain"
                  />
                </div>
              ))}
            </div>

            <DialogFooter>
              <Button size="sm" onClick={() => setPreviewPhotos(null)}>
                Close Preview
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* ========================================================================= */}
      {/* SCHEDULE RETURN PICKUP MODAL */}
      {/* ========================================================================= */}
      <Dialog open={!!schedulingReturn} onOpenChange={pickupGuard.guardOpenChange((val: boolean) => { if (!val) setSchedulingReturn(null); })}>
        <DialogContent className="sm:max-w-md max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-600" />
              <span>Schedule Return Pickup & Assign Agent</span>
            </DialogTitle>
            <DialogDescription>
              Assign pickup day, time slot window, and delivery executive details for Return #
              {schedulingReturn?.id.substring(0, 8)}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div>
              <Label htmlFor="pickupDate" className="font-semibold text-xs">
                Pickup Date *
              </Label>
              <Input
                id="pickupDate"
                type="date"
                value={pickupDateInput}
                onChange={(e) => setPickupDateInput(e.target.value)}
                className="mt-1"
              />
            </div>

            <div>
              <Label htmlFor="timeSlot" className="font-semibold text-xs">
                Pickup Time Window Slot *
              </Label>
              <select
                id="timeSlot"
                value={pickupTimeSlotInput}
                onChange={(e) => setPickupTimeSlotInput(e.target.value)}
                className="w-full border rounded-lg p-2 bg-background mt-1 font-medium text-xs"
              >
                <option value="09:00 AM - 12:00 PM">09:00 AM - 12:00 PM (Morning)</option>
                <option value="10:00 AM - 02:00 PM">10:00 AM - 02:00 PM (Mid-Day)</option>
                <option value="02:00 PM - 06:00 PM">02:00 PM - 06:00 PM (Afternoon)</option>
                <option value="06:00 PM - 09:00 PM">06:00 PM - 09:00 PM (Evening)</option>
              </select>
            </div>

            <div>
              <Label htmlFor="agentName" className="font-semibold text-xs">
                Delivery Executive Name *
              </Label>
              <Input
                id="agentName"
                placeholder="e.g. Ramesh Kumar (YOX Logistics)"
                value={pickupAgentNameInput}
                onChange={(e) => setPickupAgentNameInput(e.target.value)}
                className="mt-1"
              />
            </div>

            <div>
              <Label htmlFor="agentPhone" className="font-semibold text-xs">
                Delivery Executive Phone Number *
              </Label>
              <Input
                id="agentPhone"
                placeholder="e.g. +91 98765 43210"
                value={pickupAgentPhoneInput}
                onChange={(e) => setPickupAgentPhoneInput(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => pickupGuard.requestClose(() => setSchedulingReturn(null))}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmSchedulePickup}
              disabled={isUpdating}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              {isUpdating ? 'Scheduling...' : 'Save & Assign Pickup'}
            </Button>
          </DialogFooter>
          {pickupGuard.prompt}
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* PROCESS REFUND MODAL */}
      {/* ========================================================================= */}
      <Dialog open={!!refundingReturn} onOpenChange={returnRefundGuard.guardOpenChange((val: boolean) => { if (!val) setRefundingReturn(null); })}>
        <DialogContent className="sm:max-w-md max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-purple-600" />
              <span>Issue Customer Refund</span>
            </DialogTitle>
            <DialogDescription>
              Enter final refund amount and reference transaction ID for Return #
              {refundingReturn?.id.substring(0, 8)}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {refundingReturn?.refundBankDetails && (
              <div className="p-3 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl space-y-1 text-xs text-amber-950 dark:text-amber-100">
                <div className="flex items-center justify-between font-bold text-amber-900 dark:text-amber-200 border-b border-amber-200/60 dark:border-amber-800/60 pb-1">
                  <span className="flex items-center gap-1.5">
                    <CreditCard size={13} className="text-amber-700 dark:text-amber-400" />
                    Customer Bank Account Details
                  </span>
                  <span className="text-[10px] bg-amber-200 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded font-mono font-bold">
                    Direct NEFT/IMPS
                  </span>
                </div>
                <div className="space-y-0.5 pt-1 text-[11px]">
                  <p><span className="text-muted-foreground">Account Holder:</span> <strong>{refundingReturn.refundBankDetails.accountHolderName}</strong></p>
                  <p><span className="text-muted-foreground">Account Number:</span> <strong className="font-mono">{refundingReturn.refundBankDetails.accountNumber}</strong></p>
                  <p><span className="text-muted-foreground">IFSC Code:</span> <strong className="font-mono">{refundingReturn.refundBankDetails.ifscCode}</strong></p>
                  {refundingReturn.refundBankDetails.bankName && (
                    <p><span className="text-muted-foreground">Bank:</span> {refundingReturn.refundBankDetails.bankName}</p>
                  )}
                </div>
              </div>
            )}

            <div>
              <Label htmlFor="refundAmt" className="font-semibold text-xs">
                Refund Amount (₹) *
              </Label>
              <Input
                id="refundAmt"
                type="number"
                value={refundAmountInput}
                onChange={(e) => setRefundAmountInput(Number(e.target.value))}
                className="mt-1 font-bold text-base"
              />
            </div>

            <div>
              <Label htmlFor="refundMethod" className="font-semibold text-xs">
                Refund Payment Method
              </Label>
              <select
                id="refundMethod"
                value={refundMethodInput}
                onChange={(e) => setRefundMethodInput(e.target.value)}
                className="w-full border rounded-lg p-2 bg-background mt-1 font-medium text-xs"
              >
                <option value="UPI / Original Payment Method">UPI / Original Payment Method</option>
                <option value="Bank Transfer (NEFT/IMPS)">Bank Transfer (NEFT/IMPS)</option>
                <option value="YOX Store Wallet Credit">YOX Store Wallet Credit</option>
              </select>
            </div>

            <div>
              <Label htmlFor="txnId" className="font-semibold text-xs">
                Refund Transaction / Reference ID *
              </Label>
              <Input
                id="txnId"
                placeholder="e.g. TXN-8877665511"
                value={refundTxnIdInput}
                onChange={(e) => setRefundTxnIdInput(e.target.value)}
                className="mt-1 font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => returnRefundGuard.requestClose(() => setRefundingReturn(null))}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmProcessRefund}
              disabled={isUpdating}
              className="bg-purple-600 hover:bg-purple-700 text-white font-bold"
            >
              {isUpdating ? 'Processing...' : 'Confirm & Complete Refund'}
            </Button>
          </DialogFooter>
          {returnRefundGuard.prompt}
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* PROCESS CANCELLED ORDER REFUND MODAL */}
      {/* ========================================================================= */}
      <Dialog open={!!refundingOrder} onOpenChange={orderRefundGuard.guardOpenChange((val: boolean) => { if (!val) setRefundingOrder(null); })}>
        <DialogContent className="sm:max-w-lg max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-purple-600" />
              <span>Process Cancellation Refund</span>
            </DialogTitle>
            <DialogDescription>
              Direct refund disbursement for cancelled Order #{refundingOrder?.orderNumber}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {refundingOrder?.cancellationBankDetails ? (
              <div className="p-4 bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl space-y-2 text-xs text-amber-950 dark:text-amber-100">
                <div className="flex items-center justify-between font-bold text-amber-900 dark:text-amber-200 border-b border-amber-200/70 dark:border-amber-800/70 pb-1.5">
                  <span className="flex items-center gap-1.5">
                    <Building2 size={14} className="text-amber-700 dark:text-amber-400" />
                    Customer Refund Bank Details
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const bankText = `Account Holder: ${refundingOrder.cancellationBankDetails?.accountHolderName}
Account Number: ${refundingOrder.cancellationBankDetails?.accountNumber}
IFSC Code: ${refundingOrder.cancellationBankDetails?.ifscCode}
Bank: ${refundingOrder.cancellationBankDetails?.bankName || 'N/A'}`;
                      navigator.clipboard.writeText(bankText);
                      toast.success('Customer bank details copied to clipboard!');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-900 dark:text-amber-200 bg-amber-200/80 dark:bg-amber-900/60 hover:bg-amber-300 dark:hover:bg-amber-900 px-2 py-0.5 rounded transition-colors"
                  >
                    <Copy size={11} />
                    <span>Copy</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-0.5">
                  <div>
                    <span className="text-muted-foreground block text-[10px]">Account Holder Name:</span>
                    <strong className="text-foreground">{refundingOrder.cancellationBankDetails.accountHolderName}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px]">Account Number:</span>
                    <strong className="font-mono text-foreground">{refundingOrder.cancellationBankDetails.accountNumber}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px]">IFSC Code:</span>
                    <strong className="font-mono text-foreground">{refundingOrder.cancellationBankDetails.ifscCode}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px]">Bank / Branch:</span>
                    <span className="text-foreground font-medium">{refundingOrder.cancellationBankDetails.bankName || 'Not specified'}</span>
                  </div>
                </div>
                {refundingOrder.cancelledReason && (
                  <div className="text-[10px] text-rose-700 dark:text-rose-300 font-semibold border-t border-amber-200/60 dark:border-amber-800/60 pt-1">
                    Cancellation Reason: {refundingOrder.cancelledReason}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl text-xs text-blue-900 dark:text-blue-200">
                <span>Original Payment Method: <strong>{refundingOrder?.paymentMethod || 'Razorpay / Online'}</strong></span>
              </div>
            )}

            <div>
              <Label htmlFor="ordRefundAmt" className="font-semibold text-xs">
                Refund Amount (₹) *
              </Label>
              <Input
                id="ordRefundAmt"
                type="number"
                value={orderRefundAmount}
                onChange={(e) => setOrderRefundAmount(Number(e.target.value))}
                className="mt-1 font-bold text-base"
              />
            </div>

            <div>
              <Label htmlFor="ordTxnId" className="font-semibold text-xs">
                {isOnlinePaidOrder(refundingOrder) ? 'Reference (optional — Razorpay issues the refund ID)' : 'Bank Transfer Transaction / Reference ID *'}
              </Label>
              <Input
                id="ordTxnId"
                placeholder="e.g. UTR-9988776655 or TXN-12345"
                value={orderRefundTxnId}
                onChange={(e) => setOrderRefundTxnId(e.target.value)}
                className="mt-1 font-mono text-xs"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                Enter the bank transfer UTR or payment gateway refund ID.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => orderRefundGuard.requestClose(() => setRefundingOrder(null))}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmOrderRefund}
              disabled={isRefundingOrder || !(orderRefundAmount > 0) || (!isOnlinePaidOrder(refundingOrder) && !orderRefundTxnId.trim())}
              className="bg-purple-600 hover:bg-purple-700 text-white font-bold"
            >
              {isRefundingOrder ? 'Processing...' : isOnlinePaidOrder(refundingOrder) ? 'Refund via Razorpay' : 'Confirm Bank Transfer Refund'}
            </Button>
          </DialogFooter>
          {orderRefundGuard.prompt}
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* COMPREHENSIVE RETURN & REFUND DETAILS DIALOG */}
      {/* ========================================================================= */}
      <ReturnDetailsDialog
        returnItem={selectedReturn}
        order={orders.find((o) => o.id === selectedReturn?.orderId || o.orderNumber === selectedReturn?.orderId)}
        isOpen={!!selectedReturn}
        onClose={handleCloseReturnModal}
        onApprove={handleApproveReturn}
        onReject={handleRejectReturn}
        onReceive={handleReceiveReturn}
        onInspect={handleInspectReturn}
        onOpenRefund={handleOpenProcessRefund}
        onOpenSchedulePickup={handleOpenSchedulePickup}
        onViewOrder={(ord) => {
          handleCloseReturnModal();
          setSelectedOrder(ord);
        }}
        onPreviewPhotos={(imgs) => setPreviewPhotos(imgs)}
        isUpdating={isUpdating}
      />
      {reasonDialog}
    </div>
  );
}

export default function AdminOrdersPage() {
  return (
    <Suspense
      fallback={
                <div className="p-6 md:p-8 space-y-6 w-full animate-pulse">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 bg-muted rounded-xl" />
            <div className="h-8 w-48 bg-muted rounded-md" />
          </div>
          <div className="h-24 w-full bg-muted rounded-xl" />
          <div className="h-[400px] w-full bg-muted rounded-xl" />
        </div>
      }
    >
      <AdminOrdersContent />
    </Suspense>
  );
}
