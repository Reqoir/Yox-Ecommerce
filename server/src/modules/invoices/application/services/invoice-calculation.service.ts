/**
 * @file invoice-calculation.service.ts
 * @layer Application › Services
 * @description Integer-paise GST calculation and financial reconciliation service for YOX Tax Invoices.
 */

import { IInvoiceLineItem } from '../../infrastructure/models/invoice.model';
import { ValidationError } from '@core/domain/errors/validation.error';

export function toPaise(rupees: number | null | undefined): number {
  const n = Number(rupees || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function formatInrFromPaise(paise: number): string {
  const rupees = fromPaise(paise);
  return `Rs. ${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function convertPaiseToIndianWords(paise: number): string {
  const absPaise = Math.abs(Math.round(paise));
  if (absPaise === 0) return 'Zero Rupees Only';

  const rupees = Math.floor(absPaise / 100);
  const remPaise = absPaise % 100;

  const units = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const convertGroup = (n: number): string => {
    let str = '';
    if (n >= 100) {
      str += `${units[Math.floor(n / 100)]} Hundred `;
      n %= 100;
    }
    if (n >= 20) {
      str += `${tens[Math.floor(n / 10)]} `;
      n %= 10;
    }
    if (n > 0) {
      str += `${units[n]} `;
    }
    return str.trim();
  };

  const toWords = (num: number): string => {
    if (num === 0) return 'Zero';
    let words = '';
    const crore = Math.floor(num / 10000000);
    let rem = num % 10000000;
    const lakh = Math.floor(rem / 100000);
    rem %= 100000;
    const thousand = Math.floor(rem / 1000);
    rem %= 1000;

    if (crore > 0) words += `${convertGroup(crore)} Crore `;
    if (lakh > 0) words += `${convertGroup(lakh)} Lakh `;
    if (thousand > 0) words += `${convertGroup(thousand)} Thousand `;
    if (rem > 0) words += convertGroup(rem);
    return words.trim();
  };

  const rupeePart = `${toWords(rupees)} ${rupees === 1 ? 'Rupee' : 'Rupees'}`;
  if (remPaise > 0) {
    return `${rupeePart} and ${toWords(remPaise)} Paise Only`;
  }
  return `${rupeePart} Only`;
}

export interface InvoiceCalcInputItem {
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  hsnCode?: string | null;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unitPrice: number;
  discount?: number;
  subtotal: number;
  taxRatePercent?: number | null;
}

export interface InvoiceCalcInput {
  subtotal: number;
  discount: number;
  shippingCharge: number;
  tax: number;
  totalAmount: number;
  items: InvoiceCalcInputItem[];
  isTaxInclusive: boolean;
  defaultTaxRatePercent: number;
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  productMetaById?: Map<string, { hsnCode?: string | null; taxRatePercent?: number | null }>;
}

export interface InvoiceCalcOutput {
  lineItems: IInvoiceLineItem[];
  summary: {
    subtotalPaise: number;
    discountPaise: number;
    shippingTaxablePaise: number;
    shippingCgstPaise: number;
    shippingSgstPaise: number;
    shippingIgstPaise: number;
    shippingTotalPaise: number;
    totalTaxablePaise: number;
    totalCgstPaise: number;
    totalSgstPaise: number;
    totalIgstPaise: number;
    totalTaxPaise: number;
    roundingAdjustmentPaise: number;
    grandTotalPaise: number;
    amountInWords: string;
  };
}

export function splitGstPaise(
  gstPaise: number,
  supplyType: 'INTRA_STATE' | 'INTER_STATE'
): { cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (gstPaise <= 0) return { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  if (supplyType === 'INTRA_STATE') {
    const cgstPaise = Math.floor(gstPaise / 2);
    const sgstPaise = gstPaise - cgstPaise;
    return { cgstPaise, sgstPaise, igstPaise: 0 };
  }
  return { cgstPaise: 0, sgstPaise: 0, igstPaise: gstPaise };
}

export function calculateInvoiceAmounts(input: InvoiceCalcInput): InvoiceCalcOutput {
  const orderSubtotalPaise = toPaise(input.subtotal);
  const orderDiscountPaise = toPaise(input.discount);
  const shippingTotalPaise = toPaise(input.shippingCharge);
  const authoritativeTotalPaise = toPaise(input.totalAmount);

  const items = input.items || [];
  const rawItemSubtotals = items.map((it) => {
    const qty = Math.max(1, Number(it.quantity) || 1);
    const sub = it.subtotal != null ? toPaise(it.subtotal) : toPaise(it.unitPrice) * qty;
    return Math.max(0, sub);
  });
  const totalRawSubtotal = rawItemSubtotals.reduce((s, v) => s + v, 0);

  // Prefer the per-line discounts captured at checkout. Their allocation is
  // financially significant when the invoice contains products with different GST rates.
  const snapshotDiscounts = items.map((item) =>
    typeof item.discount === 'number' && Number.isFinite(item.discount)
      ? Math.max(0, toPaise(item.discount))
      : null
  );
  const snapshotDiscountTotal = snapshotDiscounts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const hasCompleteDiscountSnapshot = snapshotDiscounts.every((value) => value !== null);
  const discountsMatchOrder = hasCompleteDiscountSnapshot && Math.abs(snapshotDiscountTotal - orderDiscountPaise) <= 1;

  let remainingDiscount = orderDiscountPaise;
  const allocatedDiscounts = discountsMatchOrder
    ? snapshotDiscounts.map((value) => value ?? 0)
    : rawItemSubtotals.map((sub, idx) => {
        if (orderDiscountPaise <= 0 || totalRawSubtotal <= 0) return 0;
        if (idx === rawItemSubtotals.length - 1) {
          return Math.min(sub, Math.max(0, remainingDiscount));
        }
        const share = Math.min(sub, Math.round((orderDiscountPaise * sub) / totalRawSubtotal));
        remainingDiscount -= share;
        return share;
      });

  let totalTaxablePaise = 0;
  let totalCgstPaise = 0;
  let totalSgstPaise = 0;
  let totalIgstPaise = 0;
  let totalLineSumPaise = 0;

  const lineItems: IInvoiceLineItem[] = items.map((it, idx) => {
    const qty = Math.max(1, Number(it.quantity) || 1);
    const unitPricePaise = toPaise(it.unitPrice);
    const lineGrossBeforeDiscount = rawItemSubtotals[idx];
    const discountPaise = allocatedDiscounts[idx] || 0;
    const netAmountPaise = Math.max(0, lineGrossBeforeDiscount - discountPaise);

    const meta = input.productMetaById?.get(it.productId);
    const gstRatePercent = Math.max(
      0,
      Number(it.taxRatePercent ?? meta?.taxRatePercent ?? input.defaultTaxRatePercent ?? 0)
    );
    const hsnCode = (it.hsnCode || meta?.hsnCode || '').trim();

    let taxableValuePaise: number;
    let lineGstPaise: number;
    let lineTotalPaise: number;

    if (input.isTaxInclusive) {
      taxableValuePaise = gstRatePercent > 0
        ? Math.round((netAmountPaise * 100) / (100 + gstRatePercent))
        : netAmountPaise;
      lineGstPaise = netAmountPaise - taxableValuePaise;
      lineTotalPaise = netAmountPaise;
    } else {
      taxableValuePaise = netAmountPaise;
      lineGstPaise = gstRatePercent > 0
        ? Math.round((taxableValuePaise * gstRatePercent) / 100)
        : 0;
      lineTotalPaise = taxableValuePaise + lineGstPaise;
    }

    const { cgstPaise, sgstPaise, igstPaise } = splitGstPaise(lineGstPaise, input.supplyType);

    totalTaxablePaise += taxableValuePaise;
    totalCgstPaise += cgstPaise;
    totalSgstPaise += sgstPaise;
    totalIgstPaise += igstPaise;
    totalLineSumPaise += lineTotalPaise;

    return {
      srNo: idx + 1,
      productId: it.productId,
      variantId: it.variantId,
      productName: it.productName,
      sku: it.sku || 'SKU',
      hsnCode,
      size: it.size ?? null,
      color: it.color ?? null,
      quantity: qty,
      unitPricePaise,
      discountPaise,
      taxableValuePaise,
      gstRatePercent,
      cgstPaise,
      sgstPaise,
      igstPaise,
      lineTotalPaise,
    };
  });

  const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
  const computedGrandPaise = totalLineSumPaise + shippingTotalPaise;
  const roundingAdjustmentPaise = authoritativeTotalPaise - computedGrandPaise;
  const maxRoundingTolerancePaise = Math.max(5, items.length * 2);

  if (Math.abs(roundingAdjustmentPaise) > maxRoundingTolerancePaise) {
    throw new ValidationError(
      `Financial reconciliation failed: order total (${fromPaise(authoritativeTotalPaise)}) differs from computed invoice total (${fromPaise(computedGrandPaise)}) by ${fromPaise(Math.abs(roundingAdjustmentPaise))} INR.`
    );
  }

  return {
    lineItems,
    summary: {
      subtotalPaise: orderSubtotalPaise || totalRawSubtotal,
      discountPaise: orderDiscountPaise,
      shippingTaxablePaise: shippingTotalPaise,
      shippingCgstPaise: 0,
      shippingSgstPaise: 0,
      shippingIgstPaise: 0,
      shippingTotalPaise,
      totalTaxablePaise,
      totalCgstPaise,
      totalSgstPaise,
      totalIgstPaise,
      totalTaxPaise,
      roundingAdjustmentPaise,
      grandTotalPaise: authoritativeTotalPaise,
      amountInWords: convertPaiseToIndianWords(authoritativeTotalPaise),
    },
  };
}
