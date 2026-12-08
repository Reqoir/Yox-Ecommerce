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
  taxRatePercent?: number | null;
}

export interface RefundableOrder {
  items: RefundableOrderItem[];
  totalAmount: number;
  pricingSnapshot?: { isTaxInclusive?: boolean; taxRatePercent?: number } | null;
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

  const isTaxInclusive = order.pricingSnapshot?.isTaxInclusive;
  const chargedLineValue = (line: RefundableOrderItem): number => {
    const net = lineNet(line);
    if (typeof isTaxInclusive !== 'boolean') return net;
    const rawRate =
      typeof line.taxRatePercent === 'number' && Number.isFinite(line.taxRatePercent)
        ? line.taxRatePercent
        : order.pricingSnapshot?.taxRatePercent;
    const rate = Math.max(0, Number(rawRate) || 0);
    if (isTaxInclusive) return net;
    const netPaise = Math.round(net * 100);
    return (netPaise + Math.round((netPaise * rate) / 100)) / 100;
  };
  const totalChargedLineValue = order.items.reduce((sum, line) => sum + chargedLineValue(line), 0);
  const lineValue = chargedLineValue(item);
  // Allocate the order's actual paid amount by each discounted, GST-aware line value.
  // This keeps partial refunds aligned with the invoice when products use different rates.
  const lineCharged = totalChargedLineValue > 0 && order.totalAmount > 0
    ? (lineValue / totalChargedLineValue) * order.totalAmount
    : lineValue;
  const perUnit = lineCharged / item.quantity;

  return Math.min(remaining, round2(perUnit * Math.min(quantity, item.quantity)));
}
