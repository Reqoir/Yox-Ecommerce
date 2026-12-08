import { calculateReturnRefundAmount, findOrderItem } from '../refund-calculator';

const order = {
  totalAmount: 2700, // 3000 gross - 300 discount (tax inclusive)
  items: [
    { variantId: 'a', productId: 'p1', quantity: 2, unitPrice: 1000, discount: 200, subtotal: 2000 },
    { variantId: 'b', productId: 'p2', quantity: 1, unitPrice: 1000, discount: 100, subtotal: 1000 },
  ],
};

describe('calculateReturnRefundAmount', () => {
  it('refunds the net paid per unit (after offers/coupons)', () => {
    const item = findOrderItem(order.items, 'a')!;
    expect(calculateReturnRefundAmount({ order, item, quantity: 1, remainingRefundable: 2700 })).toBe(900);
  });

  it('includes tax that was charged on top of exclusive prices', () => {
    const taxed = { ...order, totalAmount: 2700 * 1.18 }; // 3186
    const item = findOrderItem(taxed.items, 'b')!;
    expect(calculateReturnRefundAmount({ order: taxed, item, quantity: 1, remainingRefundable: 3186 })).toBe(1062);
  });

  it('allocates exclusive GST refunds using each returned product rate', () => {
    const mixedRateOrder = {
      totalAmount: 3060,
      pricingSnapshot: { isTaxInclusive: false, taxRatePercent: 18 },
      items: [
        { variantId: 'low', quantity: 1, unitPrice: 1000, discount: 100, subtotal: 1000, taxRatePercent: 5 },
        { variantId: 'high', quantity: 1, unitPrice: 2000, discount: 200, subtotal: 2000, taxRatePercent: 12 },
      ],
    };
    const refund = calculateReturnRefundAmount({
      order: mixedRateOrder,
      item: mixedRateOrder.items[0],
      quantity: 1,
      remainingRefundable: 3060,
    });

    // ₹900 + 5% GST = ₹945 of the ₹2,961 merchandise total, plus its share of ₹99 shipping.
    expect(refund).toBe(976.6);
  });

  it('refunds the exact remaining balance on the final return (no rounding leftovers)', () => {
    const odd = {
      totalAmount: 1000,
      items: [{ variantId: 'x', quantity: 3, unitPrice: 333.34, discount: 0.02, subtotal: 1000.02 }],
    };
    const item = odd.items[0];
    const first = calculateReturnRefundAmount({ order: odd, item, quantity: 1, remainingRefundable: 1000 });
    const second = calculateReturnRefundAmount({ order: odd, item, quantity: 2, remainingRefundable: 1000 - first, otherRefundedQty: 1 });
    expect(Number((first + second).toFixed(2))).toBe(1000);
  });

  it('never exceeds the remaining refundable balance', () => {
    const item = findOrderItem(order.items, 'a')!;
    expect(calculateReturnRefundAmount({ order, item, quantity: 2, remainingRefundable: 500 })).toBe(500);
  });
});
