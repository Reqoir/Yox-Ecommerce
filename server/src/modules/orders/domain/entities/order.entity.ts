/**
 * @file order.entity.ts
 * @layer Domain › Entities
 * @description Defines the core Order aggregate root, OrderItem value object, shipping address snapshot, and state machine transition rules.
 */

import { BaseEntity, EntityProps } from '@core/domain/entities/base.entity';

export type OrderStatus =
  | 'PLACED'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'RETURNED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
export type PaymentMethod = 'COD' | 'RAZORPAY' | 'CARD' | 'UPI' | 'NET_BANKING' | 'WALLET';

export interface OrderItemSnapshot {
  id?: string;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  weight?: number | null;
  imageUrl?: string | null;
}

export interface ShippingAddressSnapshot {
  fullName: string;
  phone: string;
  streetAddress: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  landmark?: string | null;
  addressType?: string | null;
}

export interface RefundBankDetails {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName?: string | null;
}

export interface OrderPricingSnapshot {
  eligibleShippingSubtotal: number;
  shippingMode?: string;
  freeShippingThreshold: number;
  standardShippingFee: number;
  shippingRule: string;
  currency: string;
  calculatedAt: Date | string;
}

export interface OrderProps extends EntityProps {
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
  paymentMethod: PaymentMethod | string;
  paymentStatus: PaymentStatus | string;
  orderStatus: OrderStatus | string;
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
  cancellationBankDetails?: RefundBankDetails | null;
  trackingNumber?: string | null;
  deliveryPartnerId?: string | null;
  shiprocketOrderId?: number | string | null;
  shiprocketShipmentId?: number | string | null;
  labelUrl?: string | null;
  invoiceUrl?: string | null;
  pricingSnapshot?: OrderPricingSnapshot | null;
}

export class Order extends BaseEntity<OrderProps> {
  private constructor(props: OrderProps) {
    super({
      ...props,
      appliedOfferIds: Array.isArray(props.appliedOfferIds) ? [...props.appliedOfferIds] : [],
      shippingAddress: { ...props.shippingAddress },
      items: props.items ? props.items.map(item => ({ ...item })) : [],
      cancellationBankDetails: props.cancellationBankDetails ? { ...props.cancellationBankDetails } : null,
      pricingSnapshot: props.pricingSnapshot ? Object.freeze({ ...props.pricingSnapshot }) : null,
    });
  }

  get orderNumber(): string { return this._props.orderNumber; }
  get userId(): string { return this._props.userId; }
  get couponId(): string | null | undefined { return this._props.couponId; }
  get appliedOfferIds(): string[] { return this._props.appliedOfferIds ? [...this._props.appliedOfferIds] : []; }
  get paymentId(): string | null | undefined { return this._props.paymentId; }
  get subtotal(): number { return this._props.subtotal; }
  get discount(): number { return this._props.discount; }
  get shippingCharge(): number { return this._props.shippingCharge; }
  get tax(): number { return this._props.tax; }
  get totalAmount(): number { return this._props.totalAmount; }
  get paymentMethod(): string { return this._props.paymentMethod; }
  get paymentStatus(): string { return this._props.paymentStatus; }
  get orderStatus(): string { return this._props.orderStatus; }
  get notes(): string | null | undefined { return this._props.notes; }
  get shippingAddress(): ShippingAddressSnapshot { return { ...this._props.shippingAddress }; }
  get items(): OrderItemSnapshot[] { return this._props.items ? this._props.items.map(item => ({ ...item })) : []; }
  get placedAt(): Date { return this._props.placedAt; }
  get confirmedAt(): Date | null | undefined { return this._props.confirmedAt; }
  get packedAt(): Date | null | undefined { return this._props.packedAt; }
  get shippedAt(): Date | null | undefined { return this._props.shippedAt; }
  get outForDeliveryAt(): Date | null | undefined { return this._props.outForDeliveryAt; }
  get deliveredAt(): Date | null | undefined { return this._props.deliveredAt; }
  get cancelledAt(): Date | null | undefined { return this._props.cancelledAt; }
  get cancelledReason(): string | null | undefined { return this._props.cancelledReason; }
  get cancellationBankDetails(): RefundBankDetails | null | undefined { return this._props.cancellationBankDetails; }
  get trackingNumber(): string | null | undefined { return this._props.trackingNumber; }
  get deliveryPartnerId(): string | null | undefined { return this._props.deliveryPartnerId; }
  get shiprocketOrderId(): number | string | null | undefined { return this._props.shiprocketOrderId; }
  get shiprocketShipmentId(): number | string | null | undefined { return this._props.shiprocketShipmentId; }
  get labelUrl(): string | null | undefined { return this._props.labelUrl; }
  get invoiceUrl(): string | null | undefined { return this._props.invoiceUrl; }
  get pricingSnapshot(): OrderPricingSnapshot | null | undefined {
    return this._props.pricingSnapshot ? Object.freeze({ ...this._props.pricingSnapshot }) : this._props.pricingSnapshot;
  }

  public attachShiprocket(details: {
    shiprocketOrderId: number | string;
    shiprocketShipmentId: number | string;
    awbCode?: string | null;
    courierName?: string | null;
    labelUrl?: string | null;
    invoiceUrl?: string | null;
  }): void {
    this._props.shiprocketOrderId = details.shiprocketOrderId;
    this._props.shiprocketShipmentId = details.shiprocketShipmentId;
    if (details.awbCode) this._props.trackingNumber = details.awbCode;
    if (details.courierName) this._props.deliveryPartnerId = details.courierName;
    if (details.labelUrl) this._props.labelUrl = details.labelUrl;
    if (details.invoiceUrl) this._props.invoiceUrl = details.invoiceUrl;
    this._props.updatedAt = new Date();
  }

  public static create(props: Omit<OrderProps, 'id' | 'createdAt' | 'updatedAt' | 'placedAt' | 'orderStatus' | 'paymentStatus'> & { orderStatus?: string; paymentStatus?: string; placedAt?: Date }): Order {
    if (!props.items || props.items.length === 0) {
      throw new Error('An order must contain at least one item');
    }
    for (const item of props.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new Error('Order item quantity must be a positive integer');
      }
      if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0 || !Number.isFinite(item.subtotal) || item.subtotal < 0) {
        throw new Error('Order item pricing must be non-negative');
      }
    }
    if (
      !Number.isFinite(props.subtotal) || props.subtotal < 0 ||
      !Number.isFinite(props.discount) || props.discount < 0 ||
      !Number.isFinite(props.shippingCharge) || props.shippingCharge < 0 ||
      !Number.isFinite(props.tax) || props.tax < 0 ||
      !Number.isFinite(props.totalAmount) || props.totalAmount < 0
    ) {
      throw new Error('Order financial amounts must be valid non-negative numbers');
    }
    const now = new Date();
    return new Order({
      id: '',
      createdAt: now,
      updatedAt: now,
      placedAt: props.placedAt || now,
      orderStatus: props.orderStatus || 'PLACED',
      // SEC-CRIT-001: Never default online/non-COD orders to PAID at creation time
      paymentStatus: props.paymentStatus || 'PENDING',
      ...props
    });
  }

  public static reconstitute(props: OrderProps): Order {
    return new Order(props);
  }

  // State machine validations and transitions
  public confirm(): void {
    if (['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(this._props.orderStatus)) {
      return;
    }
    if (this._props.orderStatus === 'CANCELLED' || this._props.orderStatus === 'RETURNED') {
      throw new Error(`Cannot confirm order from status: ${this._props.orderStatus}`);
    }
    this._props.orderStatus = 'CONFIRMED';
    if (!this._props.confirmedAt) this._props.confirmedAt = new Date();
    this._props.updatedAt = new Date();
  }

  public pack(): void {
    if (['PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(this._props.orderStatus)) {
      return;
    }
    if (this._props.orderStatus === 'CANCELLED' || this._props.orderStatus === 'RETURNED') {
      throw new Error(`Cannot pack order from status: ${this._props.orderStatus}`);
    }
    this._props.orderStatus = 'PACKED';
    if (!this._props.packedAt) this._props.packedAt = new Date();
    this._props.updatedAt = new Date();
  }

  public ship(trackingNumber?: string, deliveryPartnerId?: string): void {
    if (['SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(this._props.orderStatus)) {
      return;
    }
    if (this._props.orderStatus === 'CANCELLED' || this._props.orderStatus === 'RETURNED') {
      throw new Error(`Cannot ship order from status: ${this._props.orderStatus}`);
    }
    this._props.orderStatus = 'SHIPPED';
    if (trackingNumber) this._props.trackingNumber = trackingNumber;
    if (deliveryPartnerId) this._props.deliveryPartnerId = deliveryPartnerId;
    if (!this._props.shippedAt) this._props.shippedAt = new Date();
    this._props.updatedAt = new Date();
  }

  public outForDelivery(): void {
    if (this._props.orderStatus === 'OUT_FOR_DELIVERY') {
      return;
    }
    if (!['CONFIRMED', 'PACKED', 'SHIPPED'].includes(this._props.orderStatus)) {
      throw new Error(`Cannot mark order out for delivery from status: ${this._props.orderStatus}`);
    }
    this._props.orderStatus = 'OUT_FOR_DELIVERY';
    if (!this._props.shippedAt) this._props.shippedAt = new Date();
    if (!this._props.outForDeliveryAt) this._props.outForDeliveryAt = new Date();
    this._props.updatedAt = new Date();
  }

  public deliver(options: { syncCodPayment?: boolean } = {}): void {
    if (!['SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(this._props.orderStatus)) {
      throw new Error(`Cannot deliver order from status: ${this._props.orderStatus}`);
    }
    const syncCodPayment = options.syncCodPayment !== false;
    this._props.orderStatus = 'DELIVERED';
    if (!this._props.deliveredAt) this._props.deliveredAt = new Date();
    if (syncCodPayment && this._props.paymentMethod === 'COD' && this._props.paymentStatus === 'PENDING') {
      this._props.paymentStatus = 'PAID';
    }
    this._props.updatedAt = new Date();
  }

  public cancel(params: { reason?: string; bankDetails?: RefundBankDetails | null; isAdmin?: boolean } | string, legacyIsAdmin = false): void {
    const reason = typeof params === 'string' ? params : params?.reason;
    const bankDetails = typeof params === 'object' ? params?.bankDetails : null;
    const isAdmin = typeof params === 'object' ? !!params?.isAdmin : legacyIsAdmin;

    // Strict Cancellation Rule: Never cancel already delivered or returned orders;
    // customers cannot cancel once packed or shipped
    if (this._props.orderStatus === 'DELIVERED' || this._props.orderStatus === 'RETURNED') {
      throw new Error(`Cannot cancel order that is already ${this._props.orderStatus}. Process a return or refund instead.`);
    }
    const nonCancellableStatuses: string[] = ['PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'];
    if (!isAdmin && nonCancellableStatuses.includes(this._props.orderStatus)) {
      throw new Error(`Cannot cancel order from current stage (${this._props.orderStatus}). Cancellation is only available before packaging and shipment.`);
    }
    if (this._props.orderStatus === 'CANCELLED') {
      throw new Error('Order is already cancelled');
    }
    this._props.orderStatus = 'CANCELLED';
    this._props.cancelledReason = reason || 'No reason provided';
    this._props.cancelledAt = new Date();
    if (bankDetails) {
      this._props.cancellationBankDetails = { ...bankDetails };
    }
    if (this._props.paymentStatus === 'PAID') {
      this._props.paymentStatus = 'REFUND_PROCESSING';
    }
    this._props.updatedAt = new Date();
  }

  public updateStatus(newStatus: OrderStatus | string, notes?: string): void {
    if (this._props.orderStatus === 'DELIVERED' && newStatus !== 'RETURNED' && newStatus !== 'DELIVERED') {
      throw new Error('Cannot change status of an order that has already been delivered. Delivered orders are final.');
    }
    if (this._props.orderStatus === 'CANCELLED' && newStatus !== 'CANCELLED') {
      throw new Error('Cannot change status of a cancelled order.');
    }
    const validStatuses: string[] = ['PLACED', 'CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'];
    if (!validStatuses.includes(newStatus)) {
      throw new Error(`Invalid order status: ${newStatus}`);
    }
    this._props.orderStatus = newStatus as OrderStatus;
    if (newStatus === 'CONFIRMED' && !this._props.confirmedAt) this._props.confirmedAt = new Date();
    if (newStatus === 'PACKED' && !this._props.packedAt) this._props.packedAt = new Date();
    if (newStatus === 'SHIPPED' && !this._props.shippedAt) this._props.shippedAt = new Date();
    if (newStatus === 'OUT_FOR_DELIVERY' && !this._props.outForDeliveryAt) this._props.outForDeliveryAt = new Date();
    if (newStatus === 'DELIVERED') {
      if (!this._props.deliveredAt) this._props.deliveredAt = new Date();
      if (this._props.paymentMethod === 'COD' && this._props.paymentStatus === 'PENDING') {
        this._props.paymentStatus = 'PAID';
      }
    }
    if (notes) {
      this._props.notes = this._props.notes ? `${this._props.notes} | ${notes}` : notes;
    }
    this._props.updatedAt = new Date();
  }

  public updatePaymentStatus(newStatus: PaymentStatus | string, paymentId?: string): void {
    const current = String(this._props.paymentStatus || 'PENDING').toUpperCase();
    const next = String(newStatus || '').toUpperCase();
    const allowedTransitions: Record<string, string[]> = {
      PENDING: ['PENDING', 'PAID', 'FAILED'],
      FAILED: ['FAILED', 'PENDING'],
      PAID: ['PAID', 'REFUND_PROCESSING', 'PARTIALLY_REFUNDED', 'REFUNDED'],
      REFUND_PROCESSING: ['REFUND_PROCESSING', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'],
      PARTIALLY_REFUNDED: ['PARTIALLY_REFUNDED', 'REFUND_PROCESSING', 'REFUNDED'],
      REFUNDED: ['REFUNDED'],
    };
    const allowed = allowedTransitions[current];
    if (!allowed || !allowed.includes(next)) {
      throw new Error(`Invalid payment status transition: ${current} -> ${next}`);
    }
    this._props.paymentStatus = next as PaymentStatus;
    if (paymentId) this._props.paymentId = paymentId;
    this._props.updatedAt = new Date();
  }
}
