/**
 * @file order.model.ts
 * @layer Infrastructure › Models
 */

import { Schema, model, Document } from 'mongoose';
import { baseSchemaOptions } from '@core/infrastructure/database/mongoose/base.schema';
import { OrderItemSnapshot, ShippingAddressSnapshot } from '../../domain/entities/order.entity';

export interface IOrderCancellationBankDetails {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName?: string | null;
}

export interface IOrderRefundReservation {
  reservationKey: string;
  amount: number;
  returnId?: string | null;
  fencingToken?: string | null;
  status?: 'ACTIVE' | 'PERSISTED' | 'RECOVERING';
  leaseExpiresAt?: Date;
  recoveryToken?: string | null;
  createdAt: Date;
}

export interface IOrderDocument extends Document {
  orderNumber: string;
  userId: string;
  couponId?: string | null;
  paymentId?: string | null;
  subtotal: number;
  discount: number;
  shippingCharge: number;
  tax: number;
  totalAmount: number;
  refundedAmount?: number;
  reservedRefundAmount?: number;
  activeRefundReservations?: IOrderRefundReservation[];
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  notes?: string | null;
  shippingAddress: ShippingAddressSnapshot;
  items: OrderItemSnapshot[];
  placedAt: Date;
  confirmedAt?: Date | null;
  packedAt?: Date | null;
  shippedAt?: Date | null;
  outForDeliveryAt?: Date | null;
  deliveredAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledReason?: string | null;
  cancellationBankDetails?: IOrderCancellationBankDetails | null;
  trackingNumber?: string | null;
  deliveryPartnerId?: string | null;
  shiprocketOrderId?: number | string | null;
  shiprocketShipmentId?: number | string | null;
  labelUrl?: string | null;
  invoiceUrl?: string | null;
  pricingSnapshot?: {
    eligibleShippingSubtotal: number;
    shippingMode?: string | null;
    freeShippingThreshold: number;
    standardShippingFee: number;
    shippingRule: string;
    taxRatePercent?: number;
    isTaxInclusive?: boolean;
    currency: string;
    calculatedAt: Date;
  } | null;
  createdAt: Date;
  updatedAt: Date;
}

const cancellationBankDetailsSchema = new Schema(
  {
    accountHolderName: { type: String, required: true },
    accountNumber: { type: String, required: true },
    ifscCode: { type: String, required: true },
    bankName: { type: String, default: null },
  },
  { _id: false }
);

const orderItemSchema = new Schema(
  {
    productId: { type: String, required: true },
    variantId: { type: String, required: true },
    productName: { type: String, required: true },
    sku: { type: String, required: true },
    size: { type: String, default: null },
    color: { type: String, default: null },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    weight: { type: Number, default: null },
    hsnCode: { type: String, default: null },
    taxRatePercent: { type: Number, default: null },
    imageUrl: { type: String, default: null },
  },
  { _id: false }
);

const shippingAddressSchema = new Schema(
  {
    fullName: { type: String, required: true },
    phone: { type: String, required: true },
    streetAddress: { type: String, required: true },
    addressLine2: { type: String, default: null },
    city: { type: String, required: true },
    state: { type: String, required: true },
    country: { type: String, required: true, default: 'India' },
    postalCode: { type: String, required: true },
    landmark: { type: String, default: null },
    addressType: { type: String, default: null },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrderDocument>(
  {
    orderNumber: { type: String, required: true, unique: true, index: true, immutable: true },
    userId: { type: String, required: true, immutable: true },
    couponId: { type: String, default: null, immutable: true },
    paymentId: { type: String, default: null },
    subtotal: { type: Number, required: true, default: 0, immutable: true },
    discount: { type: Number, required: true, default: 0, immutable: true },
    shippingCharge: { type: Number, required: true, default: 0, immutable: true },
    tax: { type: Number, required: true, default: 0, immutable: true },
    totalAmount: { type: Number, required: true, default: 0, immutable: true },
    refundedAmount: { type: Number, required: true, default: 0, min: 0 },
    reservedRefundAmount: { type: Number, required: true, default: 0, min: 0 },
    activeRefundReservations: {
      type: [
        new Schema(
          {
            reservationKey: { type: String, required: true },
            amount: { type: Number, required: true, min: 0 },
            returnId: { type: String, default: null },
            fencingToken: { type: String, default: null },
            status: { type: String, enum: ['ACTIVE', 'PERSISTED', 'RECOVERING'], default: 'ACTIVE' },
            leaseExpiresAt: { type: Date, default: () => new Date(Date.now() + 30000) },
            recoveryToken: { type: String, default: null },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    paymentMethod: { type: String, required: true, immutable: true },
    paymentStatus: { type: String, required: true, index: true },
    orderStatus: { type: String, required: true, index: true },
    notes: { type: String, default: null },
    shippingAddress: { type: shippingAddressSchema, required: true },
    items: { type: [orderItemSchema], required: true, immutable: true },
    placedAt: { type: Date, default: Date.now },
    confirmedAt: { type: Date, default: null },
    packedAt: { type: Date, default: null },
    shippedAt: { type: Date, default: null },
    outForDeliveryAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledReason: { type: String, default: null },
    cancellationBankDetails: { type: cancellationBankDetailsSchema, default: null },
    trackingNumber: { type: String, default: null },
    deliveryPartnerId: { type: String, default: null },
    shiprocketOrderId: { type: Schema.Types.Mixed, default: null },
    shiprocketShipmentId: { type: Schema.Types.Mixed, default: null },
    labelUrl: { type: String, default: null },
    invoiceUrl: { type: String, default: null },
    pricingSnapshot: {
      type: new Schema(
        {
          eligibleShippingSubtotal: { type: Number, required: true },
          shippingMode: { type: String, default: null },
          freeShippingThreshold: { type: Number, required: true },
          standardShippingFee: { type: Number, required: true },
          shippingRule: { type: String, required: true },
          taxRatePercent: { type: Number, default: 18 },
          isTaxInclusive: { type: Boolean, default: true },
          currency: { type: String, default: 'INR' },
          calculatedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: null,
      immutable: true,
    },
  },
  {
    ...(baseSchemaOptions as any),
    collection: 'orders',
  }
);

orderSchema.index({ createdAt: -1 });
orderSchema.index({ userId: 1, createdAt: -1 });

export const OrderModel = model<IOrderDocument>('Order', orderSchema);
