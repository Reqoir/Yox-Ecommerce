/**
 * @file invoice.model.ts
 * @layer Infrastructure › Models
 */

import { Schema, model, Document } from 'mongoose';

export type InvoiceDocumentType = 'TAX_INVOICE' | 'CREDIT_NOTE';
export type InvoiceStatus = 'ISSUED' | 'CANCELLED' | 'CREDIT_NOTE_ISSUED';

export interface IInvoiceLineItem {
  srNo: number;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  hsnCode: string;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  taxableValuePaise: number;
  gstRatePercent: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface IInvoiceDocument extends Document {
  invoiceNumber: string;
  documentType: InvoiceDocumentType;
  status: InvoiceStatus;
  orderId: string;
  orderNumber: string;
  userId: string;
  financialYear: string;
  issuedAt: Date;
  cancelledAt?: Date | null;
  creditNoteNumber?: string | null;
  creditNoteNumbers?: string[];
  refundId?: string | null;
  parentInvoiceNumber?: string | null;
  sellerSnapshot: {
    legalName: string;
    storeName: string;
    address: string;
    gstin: string;
    pan: string;
    state: string;
    stateCode: string;
    supportEmail: string;
    supportPhone: string;
    authorizedSignatory: string;
  };
  buyerSnapshot: {
    fullName: string;
    email?: string | null;
    phone: string;
    billingAddress: string;
    customerGstin?: string | null;
  };
  shippingSnapshot: {
    fullName: string;
    phone: string;
    streetAddress: string;
    addressLine2?: string | null;
    landmark?: string | null;
    city: string;
    state: string;
    stateCode: string;
    postalCode: string;
    country: string;
  };
  placeOfSupply: {
    state: string;
    stateCode: string;
    supplyType: 'INTRA_STATE' | 'INTER_STATE';
    basis: string;
  };
  paymentSnapshot: {
    paymentMethod: string;
    paymentStatus: string;
    transactionId?: string | null;
  };
  isTaxInclusive: boolean;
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
  terms: string;
  pdfChecksum?: string | null;
  pdfData?: Buffer | null;
  createdAt: Date;
  updatedAt: Date;
}

const invoiceLineItemSchema = new Schema<IInvoiceLineItem>(
  {
    srNo: { type: Number, required: true },
    productId: { type: String, required: true },
    variantId: { type: String, required: true },
    productName: { type: String, required: true },
    sku: { type: String, required: true },
    hsnCode: { type: String, default: '' },
    size: { type: String, default: null },
    color: { type: String, default: null },
    quantity: { type: Number, required: true },
    unitPricePaise: { type: Number, required: true },
    discountPaise: { type: Number, required: true },
    taxableValuePaise: { type: Number, required: true },
    gstRatePercent: { type: Number, required: true },
    cgstPaise: { type: Number, required: true },
    sgstPaise: { type: Number, required: true },
    igstPaise: { type: Number, required: true },
    lineTotalPaise: { type: Number, required: true },
  },
  { _id: false }
);

const invoiceSchema = new Schema<IInvoiceDocument>(
  {
    invoiceNumber: { type: String, required: true, unique: true, trim: true },
    documentType: {
      type: String,
      required: true,
      enum: ['TAX_INVOICE', 'CREDIT_NOTE'],
      default: 'TAX_INVOICE',
    },
    status: {
      type: String,
      required: true,
      enum: ['ISSUED', 'CANCELLED', 'CREDIT_NOTE_ISSUED'],
      default: 'ISSUED',
      index: true,
    },
    orderId: { type: String, required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    financialYear: { type: String, required: true },
    issuedAt: { type: Date, required: true, default: Date.now },
    cancelledAt: { type: Date, default: null },
    creditNoteNumber: { type: String, default: null },
    creditNoteNumbers: { type: [String], default: [] },
    refundId: { type: String, default: null, index: true },
    parentInvoiceNumber: { type: String, default: null },
    sellerSnapshot: { type: Schema.Types.Mixed, required: true },
    buyerSnapshot: { type: Schema.Types.Mixed, required: true },
    shippingSnapshot: { type: Schema.Types.Mixed, required: true },
    placeOfSupply: { type: Schema.Types.Mixed, required: true },
    paymentSnapshot: { type: Schema.Types.Mixed, required: true },
    isTaxInclusive: { type: Boolean, required: true, default: true },
    lineItems: { type: [invoiceLineItemSchema], required: true },
    summary: { type: Schema.Types.Mixed, required: true },
    terms: { type: String, default: '' },
    pdfChecksum: { type: String, default: null },
    pdfData: { type: Buffer, default: null, select: false },
  },
  { timestamps: true }
);

invoiceSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: { documentType: 'TAX_INVOICE' },
    name: 'uniq_tax_invoice_per_order',
  }
);

invoiceSchema.index(
  { orderId: 1, refundId: 1 },
  {
    unique: true,
    partialFilterExpression: { documentType: 'CREDIT_NOTE', refundId: { $type: 'string' } },
    name: 'uniq_credit_note_per_refund',
  }
);

export const InvoiceModel = model<IInvoiceDocument>('Invoice', invoiceSchema);
