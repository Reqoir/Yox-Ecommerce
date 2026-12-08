'use client';

import React from 'react';
import { BackendOrder } from '@/lib/api/orders';
import { YoxInvoiceDTO } from '@/lib/api/invoices';
import { useStoreSettingsStore } from '@/store/useStoreSettingsStore';

interface PrintableInvoiceProps {
  order: BackendOrder | null;
  invoice?: YoxInvoiceDTO | null;
  mode?: 'TAX_INVOICE' | 'ORDER_CONFIRMATION';
  fallbackOrderNumber?: string;
  fallbackTotal?: number;
  fallbackPaymentMethod?: string;
  fallbackPaymentStatus?: string;
  fallbackDate?: string;
  fallbackAddress?: any;
  fallbackItems?: any[];
}

function fmtInrFromPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PrintableInvoice({
  order,
  invoice,
  mode,
  fallbackOrderNumber,
  fallbackTotal,
  fallbackPaymentMethod,
  fallbackPaymentStatus,
  fallbackAddress,
  fallbackItems,
}: PrintableInvoiceProps) {
  const { config } = useStoreSettingsStore();

  const isTaxInvoice = Boolean(invoice) || mode === 'TAX_INVOICE';
  const isIntra = invoice ? invoice.placeOfSupply?.supplyType === 'INTRA_STATE' : true;

  const orderNumber = invoice?.orderNumber || order?.orderNumber || fallbackOrderNumber || 'YOX-ORDER';
  const docTitle = invoice?.documentType === 'CREDIT_NOTE'
    ? 'CREDIT NOTE'
    : isTaxInvoice
      ? 'TAX INVOICE'
      : 'ORDER CONFIRMATION RECEIPT';

  const sellerName = invoice?.sellerSnapshot?.legalName || config.legalName || config.storeName || "YOX Men's Fashion";
  const sellerBrand = invoice?.sellerSnapshot?.storeName || config.storeName || "YOX Men's Fashion";
  const sellerAddress = invoice?.sellerSnapshot?.address || config.storeAddress || '';
  const sellerGstin = invoice?.sellerSnapshot?.gstin || (isTaxInvoice ? config.gstin : '') || '';
  const sellerPan = invoice?.sellerSnapshot?.pan || (isTaxInvoice ? config.pan : '') || '';
  const sellerEmail = invoice?.sellerSnapshot?.supportEmail || config.supportEmail || '';
  const sellerPhone = invoice?.sellerSnapshot?.supportPhone || config.supportPhone || '';
  const signatory = invoice?.sellerSnapshot?.authorizedSignatory || config.authorizedSignatory || 'Authorized Signatory';

  const issuedDateObj = invoice?.issuedAt
    ? new Date(invoice.issuedAt)
    : order?.placedAt
      ? new Date(order.placedAt)
      : new Date();
  const formattedDate = issuedDateObj.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const ship = invoice?.shippingSnapshot || order?.shippingAddress || fallbackAddress;
  const paymentMethod = invoice?.paymentSnapshot?.paymentMethod || order?.paymentMethod || fallbackPaymentMethod || 'RAZORPAY';
  const paymentStatus = invoice?.paymentSnapshot?.paymentStatus || order?.paymentStatus || fallbackPaymentStatus || 'PENDING';
  const transactionId = invoice?.paymentSnapshot?.transactionId || order?.paymentId;

  const posText = invoice
    ? `${invoice.placeOfSupply?.state || 'N/A'}${invoice.placeOfSupply?.stateCode ? ` (${invoice.placeOfSupply.stateCode})` : ''}`
    : `${ship?.state || config.sellerState || 'India'}`;

  // Use authoritative backend invoice line items/summary when available; otherwise mirror order totals
  const fallbackTotalNum = order?.totalAmount ?? fallbackTotal ?? 0;
  const fallbackSubtotalNum = order?.subtotal ?? fallbackTotalNum;
  const fallbackDiscountNum = order?.discount ?? 0;
  const fallbackShippingNum = order?.shippingCharge ?? 0;
  const fallbackTaxNum = order?.tax ?? 0;
  const fallbackTaxRate = order?.pricingSnapshot?.taxRatePercent ?? config.taxRatePercent ?? 18;
  const isTaxInclusive = invoice ? invoice.isTaxInclusive : (order?.pricingSnapshot?.isTaxInclusive ?? config.isTaxInclusive ?? true);

  return (
    <div className="invoice-container bg-white text-slate-900 font-sans text-[11px] leading-relaxed p-6 sm:p-8 max-w-[820px] mx-auto border border-gray-200 rounded-sm print:border-0 print:p-0 print:max-w-none">
      {/* Header */}
      <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4 mb-4 gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-2xl font-black tracking-wider text-slate-900 uppercase">YOX</span>
            <span className="text-[10px] px-2 py-0.5 bg-slate-900 text-white font-bold tracking-widest uppercase rounded-[2px]">
              FASHION
            </span>
          </div>
          <p className="text-xs font-bold text-slate-800 mt-1">{sellerName}</p>
          {sellerBrand !== sellerName && (
            <p className="text-[10px] text-slate-600">{sellerBrand}</p>
          )}
          {sellerAddress && (
            <p className="text-[10px] text-slate-600 max-w-xs leading-normal mt-0.5">{sellerAddress}</p>
          )}
          {(sellerGstin || sellerPan) && (
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-800 mt-1">
              {sellerGstin && <span>GSTIN: {sellerGstin}</span>}
              {sellerGstin && sellerPan && <span>•</span>}
              {sellerPan && <span>PAN: {sellerPan}</span>}
            </div>
          )}
          {(sellerEmail || sellerPhone) && (
            <p className="text-[10px] text-slate-500 mt-0.5">
              {[sellerEmail, sellerPhone].filter(Boolean).join(' • ')}
            </p>
          )}
        </div>

        <div className="text-right shrink-0">
          <div className="inline-block px-3 py-1 bg-slate-100 border border-slate-300 font-extrabold text-xs uppercase tracking-wider text-slate-900 mb-1.5">
            {docTitle}
          </div>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
            {isTaxInvoice ? 'Original for Recipient' : 'Order Summary Receipt'}
          </p>
          <div className="mt-2 space-y-0.5 text-[10px] text-slate-700">
            {invoice?.invoiceNumber && (
              <p className="font-bold text-slate-900 font-mono">Invoice #{invoice.invoiceNumber}</p>
            )}
            <p className="font-mono">Order #{orderNumber}</p>
            <p>Date: {formattedDate}</p>
            <p>Place of Supply: {posText}</p>
          </div>
        </div>
      </div>

      {/* Parties & Payment */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border border-slate-200 rounded-[2px] p-3.5 mb-4 bg-slate-50/50">
        <div>
          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block mb-1">
            BILL TO &amp; SHIP TO
          </span>
          <p className="text-xs font-bold text-slate-900">{ship?.fullName || order?.customer?.fullName || 'Customer'}</p>
          <div className="text-slate-600 space-y-0.5 mt-0.5 text-[10px]">
            <p>{ship?.streetAddress || 'Address on file'}</p>
            {ship?.addressLine2 && <p>{ship.addressLine2}</p>}
            {ship?.landmark && <p>Landmark: {ship.landmark}</p>}
            <p>
              {ship?.city ? `${ship.city}, ${ship.state} - ${ship.postalCode}` : 'Delivery Address'}
            </p>
            <p className="font-medium text-slate-800 pt-0.5">Phone: {ship?.phone || order?.customer?.phone || 'N/A'}</p>
          </div>
        </div>

        <div className="sm:border-l border-slate-200 sm:pl-4 space-y-1 text-[10px] text-slate-700">
          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block mb-1">
            PAYMENT &amp; TAX DETAILS
          </span>
          <div className="flex justify-between">
            <span className="text-slate-500">Payment Mode:</span>
            <span className="font-semibold text-slate-900">{paymentMethod}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Payment Status:</span>
            <span className={`font-bold uppercase ${paymentStatus === 'PAID' ? 'text-emerald-700' : 'text-amber-700'}`}>
              {paymentStatus}
            </span>
          </div>
          {transactionId && (
            <div className="flex justify-between">
              <span className="text-slate-500">Transaction ID:</span>
              <span className="font-mono text-slate-800 truncate max-w-[160px]">{transactionId}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-500">Tax Mode:</span>
            <span className="font-medium text-slate-800">
              {isTaxInclusive ? 'Tax-Inclusive' : 'Tax-Exclusive'}
            </span>
          </div>
          {invoice && (
            <div className="flex justify-between">
              <span className="text-slate-500">Supply Type:</span>
              <span className="font-medium text-slate-800">
                {isIntra ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Line Items Table */}
      <div className="border border-slate-300 rounded-[2px] overflow-x-auto mb-4">
        {invoice ? (
          <table className="w-full text-left border-collapse text-[10px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-800 uppercase font-bold">
                <th className="py-2 px-2 text-center">#</th>
                <th className="py-2 px-2">Item &amp; SKU</th>
                <th className="py-2 px-2 text-center">HSN</th>
                <th className="py-2 px-2 text-center">Qty</th>
                <th className="py-2 px-2 text-right">Taxable</th>
                <th className="py-2 px-2 text-center">GST%</th>
                {isIntra ? (
                  <>
                    <th className="py-2 px-2 text-right">CGST</th>
                    <th className="py-2 px-2 text-right">SGST</th>
                  </>
                ) : (
                  <th className="py-2 px-2 text-right">IGST</th>
                )}
                <th className="py-2 px-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {invoice.lineItems.map((item) => (
                <tr key={item.srNo}>
                  <td className="py-2 px-2 text-center text-slate-500 font-mono">{item.srNo}</td>
                  <td className="py-2 px-2">
                    <p className="font-bold text-slate-900">{item.productName}</p>
                    <p className="text-[9px] text-slate-500 font-mono">
                      SKU: {item.sku}
                      {item.size ? ` | ${item.size}` : ''}
                      {item.color ? ` | ${item.color}` : ''}
                    </p>
                  </td>
                  <td className="py-2 px-2 text-center font-mono">{item.hsnCode || '—'}</td>
                  <td className="py-2 px-2 text-center font-bold">{item.quantity}</td>
                  <td className="py-2 px-2 text-right font-mono">{fmtInrFromPaise(item.taxableValuePaise)}</td>
                  <td className="py-2 px-2 text-center font-mono">{item.gstRatePercent}%</td>
                  {isIntra ? (
                    <>
                      <td className="py-2 px-2 text-right font-mono">{fmtInrFromPaise(item.cgstPaise)}</td>
                      <td className="py-2 px-2 text-right font-mono">{fmtInrFromPaise(item.sgstPaise)}</td>
                    </>
                  ) : (
                    <td className="py-2 px-2 text-right font-mono">{fmtInrFromPaise(item.igstPaise)}</td>
                  )}
                  <td className="py-2 px-2 text-right font-mono font-bold">{fmtInrFromPaise(item.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-[10px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-800 uppercase font-bold">
                <th className="py-2 px-2 text-center">#</th>
                <th className="py-2 px-2">Description</th>
                <th className="py-2 px-2 text-center">Qty</th>
                <th className="py-2 px-2 text-right">Unit Price</th>
                <th className="py-2 px-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {(order?.items || fallbackItems || []).map((item: any, idx: number) => (
                <tr key={idx}>
                  <td className="py-2 px-2 text-center text-slate-500 font-mono">{idx + 1}</td>
                  <td className="py-2 px-2 font-bold text-slate-900">{item.productName}</td>
                  <td className="py-2 px-2 text-center font-bold">{item.quantity || 1}</td>
                  <td className="py-2 px-2 text-right font-mono">₹{Number(item.unitPrice || 0).toLocaleString('en-IN')}</td>
                  <td className="py-2 px-2 text-right font-mono font-bold">
                    ₹{Number(item.subtotal || (item.unitPrice || 0) * (item.quantity || 1)).toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start mb-4">
        <div className="bg-slate-50 border border-slate-200 p-3 rounded-[2px]">
          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider block mb-0.5">
            AMOUNT IN WORDS
          </span>
          <p className="font-bold text-slate-900 text-[11px]">
            {invoice?.summary?.amountInWords || `INR ${fallbackTotalNum.toLocaleString('en-IN')} Only`}
          </p>
        </div>

        <div className="space-y-1 text-[11px]">
          {invoice ? (
            <>
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal:</span>
                <span className="font-mono">{fmtInrFromPaise(invoice.summary.subtotalPaise)}</span>
              </div>
              {invoice.summary.discountPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount:</span>
                  <span className="font-mono">-{fmtInrFromPaise(invoice.summary.discountPaise)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600">Taxable Value:</span>
                <span className="font-mono">{fmtInrFromPaise(invoice.summary.totalTaxablePaise)}</span>
              </div>
              {isIntra ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-slate-600">CGST:</span>
                    <span className="font-mono">{fmtInrFromPaise(invoice.summary.totalCgstPaise)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">SGST:</span>
                    <span className="font-mono">{fmtInrFromPaise(invoice.summary.totalSgstPaise)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between">
                  <span className="text-slate-600">IGST:</span>
                  <span className="font-mono">{fmtInrFromPaise(invoice.summary.totalIgstPaise)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600">Shipping:</span>
                <span className="font-mono">
                  {invoice.summary.shippingTotalPaise > 0 ? fmtInrFromPaise(invoice.summary.shippingTotalPaise) : 'FREE'}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-900 pt-1.5 font-extrabold text-xs text-slate-900">
                <span>Grand Total:</span>
                <span className="font-mono">{fmtInrFromPaise(invoice.summary.grandTotalPaise)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between">
                <span className="text-slate-600">Subtotal:</span>
                <span className="font-mono">₹{fallbackSubtotalNum.toLocaleString('en-IN')}</span>
              </div>
              {fallbackDiscountNum > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount:</span>
                  <span className="font-mono">-₹{fallbackDiscountNum.toLocaleString('en-IN')}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600">GST ({fallbackTaxRate}%):</span>
                <span className="font-mono">
                  {isTaxInclusive ? 'Included' : `₹${fallbackTaxNum.toLocaleString('en-IN')}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Shipping:</span>
                <span className="font-mono">
                  {fallbackShippingNum > 0 ? `₹${fallbackShippingNum.toLocaleString('en-IN')}` : 'FREE'}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-900 pt-1.5 font-extrabold text-xs text-slate-900">
                <span>Grand Total:</span>
                <span className="font-mono">₹{fallbackTotalNum.toLocaleString('en-IN')}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-slate-200 pt-3 flex flex-col sm:flex-row justify-between gap-3 text-[10px] text-slate-500">
        <p className="max-w-md">
          <strong className="text-slate-700">Declaration:</strong>{' '}
          {invoice?.terms || config.invoiceTerms || 'This is a computer-generated document and does not require a physical signature.'}
        </p>
        <div className="text-right shrink-0">
          <p className="font-bold text-slate-800">For {sellerName}</p>
          <p className="mt-2">{signatory}</p>
        </div>
      </div>
    </div>
  );
}
