/**
 * @file invoice-counter.model.ts
 * @layer Infrastructure › Models
 */

import { Schema, model, Document } from 'mongoose';

export interface IInvoiceCounterDocument extends Document {
  key: string;
  seq: number;
}

const invoiceCounterSchema = new Schema<IInvoiceCounterDocument>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { timestamps: true }
);

export const InvoiceCounterModel = model<IInvoiceCounterDocument>('InvoiceCounter', invoiceCounterSchema);
