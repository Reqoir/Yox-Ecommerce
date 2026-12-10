/**
 * @file order.dto.ts
 * @layer Application › DTOs
 */

import { OrderItemSnapshot, OrderPricingSnapshot, ShippingAddressSnapshot } from '../../domain/entities/order.entity';

export interface DirectBuyItemDTO {
  variantId: string;
  quantity: number;
  price?: number;
}

export interface PlaceOrderRequestDTO {
  addressId?: string;
  shippingAddress?: ShippingAddressSnapshot;
  paymentMethod: string;
  paymentId?: string;
  couponId?: string;
  notes?: string;
  directBuyItem?: DirectBuyItemDTO;
  expectedTotalAmount?: number;
  expectedShippingCharge?: number;
}

export interface CancelOrderRequestDTO {
  reason?: string;
  bankDetails?: {
    accountHolderName: string;
    accountNumber: string;
    ifscCode: string;
    bankName?: string;
  };
}

export interface ShipOrderRequestDTO {
  trackingNumber?: string;
  deliveryPartnerId?: string;
}

export interface UpdateOrderStatusRequestDTO {
  status: string;
  notes?: string;
}

export interface OrderResponseDTO {
  id: string;
  orderNumber: string;
  userId: string;
  couponId?: string | null;
  appliedOfferIds?: string[];
  paymentId?: string | null;
  subtotal: number;
  discount: number;
  shippingCharge: number;
  tax: number;
  totalAmount: number;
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
  cancellationBankDetails?: {
    accountHolderName: string;
    accountNumber: string;
    ifscCode: string;
    bankName?: string | null;
    submittedAt?: Date;
  } | null;
  trackingNumber?: string | null;
  deliveryPartnerId?: string | null;
  shiprocketOrderId?: number | string | null;
  shiprocketShipmentId?: number | string | null;
  labelUrl?: string | null;
  invoiceUrl?: string | null;
  pricingSnapshot?: OrderPricingSnapshot | null;
  estimatedDeliveryDate?: Date | null;
  customer?: {
    id: string;
    fullName: string;
    email: string;
    phone?: string | null;
  } | null;
  createdAt?: Date;
  updatedAt?: Date;
}
