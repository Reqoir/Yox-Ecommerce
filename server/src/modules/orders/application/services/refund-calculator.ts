/**
 * @file refund-calculator.ts
 * @layer Application › Services
 *
 * Single source of truth for how much a customer gets back when returning
 * order items. Each order line is refunded its proportional share of what was
 * actually charged (order.totalAmount) — i.e. net of automatic offers and
 * coupons, and including any tax charged on top of exclusive prices.
 * The last return on an order refunds the exact remaining balance, so a fully
 * returned order is always refunded in full with no rounding leftovers.
 */

export interface RefundableOrderItem {
  id?: string;
  variantId?: string;
  productId?: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  subtotal?: number;
}

export interface RefundableOrder {
  items: RefundableOrderItem[];
  totalAmount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function findOrderItem<T extends RefundableOrderItem>(items: T[], key: string): T | undefined {
  return (
    items.find((i) => i.variantId === key) ||
    items.find((i) => i.id === key) ||
    items.find((i) => i.productId === key)
  );
}

function lineNet(item: RefundableOrderItem): number {
  const gross = Number.isFinite(item.subtotal) ? Number(item.subtotal) : (item.unitPrice || 0) * (item.quantity || 0);
  return Math.max(0, gross - (item.discount || 0));
}

/**
 * @param order               order snapshot
 * @param item                the order line being returned
 * @param quantity            units being refunded in this return
 * @param remainingRefundable order.totalAmount minus refunds already completed/in progress
 * @param otherRefundedQty    units of this order already refunded through other returns
 */
export function calculateReturnRefundAmount(params: {
  order: RefundableOrder;
  item: RefundableOrderItem;
  quantity: number;
  remainingRefundable: number;
  otherRefundedQty?: number;
}): number {
  const { order, item, quantity } = params;
  const remaining = Math.max(0, round2(params.remainingRefundable));
  if (!item || quantity <= 0 || !item.quantity) return 0;

  const totalOrderedQty = order.items.reduce((sum, i) => sum + (i.quantity || 0), 0);
  const isFinalReturn = (params.otherRefundedQty || 0) + quantity >= totalOrderedQty;
  if (isFinalReturn) return remaining;

  const sumNets = order.items.reduce((sum, i) => sum + lineNet(i), 0);
  const net = lineNet(item);
  // Share of the amount actually charged (covers tax / shipping added on top)
  const lineCharged = sumNets > 0 && order.totalAmount > 0 ? (net / sumNets) * order.totalAmount : net;
  const perUnit = lineCharged / item.quantity;

  return Math.min(remaining, round2(perUnit * Math.min(quantity, item.quantity)));
}
