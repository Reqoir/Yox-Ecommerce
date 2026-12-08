/**
 * @file order.repository.ts
 * @layer Infrastructure › Repositories
 */

import crypto from 'crypto';
import { Types } from 'mongoose';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { Order } from '../../domain/entities/order.entity';
import { OrderModel, IOrderDocument } from '../models/order.model';
import { RefundModel } from '../../../payments/infrastructure/models/payment.model';
import { escapeRegex } from '@shared/utils/validation.helper';

export class OrderRepository implements IOrderRepository {
  private toDomain(doc: IOrderDocument): Order {
    const data = doc.toObject ? doc.toObject() : doc;
    return Order.reconstitute({
      id: doc._id ? doc._id.toString() : data.id || '',
      orderNumber: data.orderNumber,
      userId: data.userId,
      couponId: data.couponId,
      paymentId: data.paymentId,
      subtotal: data.subtotal,
      discount: data.discount,
      shippingCharge: data.shippingCharge,
      tax: data.tax,
      totalAmount: data.totalAmount,
      paymentMethod: data.paymentMethod,
      paymentStatus: data.paymentStatus,
      orderStatus: data.orderStatus,
      notes: data.notes,
      shippingAddress: data.shippingAddress,
      items: data.items ? data.items.map((item: any) => ({
        id: item._id ? item._id.toString() : item.id,
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName,
        sku: item.sku,
        size: item.size,
        color: item.color,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: item.discount,
        subtotal: item.subtotal,
        weight: item.weight ?? null,
        hsnCode: item.hsnCode ?? null,
        taxRatePercent: item.taxRatePercent ?? null,
        imageUrl: item.imageUrl || item.image || null,
      })) : [],
      placedAt: data.placedAt || data.createdAt || new Date(),
      confirmedAt: data.confirmedAt,
      packedAt: data.packedAt,
      shippedAt: data.shippedAt,
      outForDeliveryAt: data.outForDeliveryAt,
      deliveredAt: data.deliveredAt,
      cancelledAt: data.cancelledAt,
      cancelledReason: data.cancelledReason,
      cancellationBankDetails: data.cancellationBankDetails,
      trackingNumber: data.trackingNumber,
      deliveryPartnerId: data.deliveryPartnerId,
      shiprocketOrderId: data.shiprocketOrderId,
      shiprocketShipmentId: data.shiprocketShipmentId,
      labelUrl: data.labelUrl,
      invoiceUrl: data.invoiceUrl,
      pricingSnapshot: data.pricingSnapshot ?? null,
      createdAt: data.createdAt || new Date(),
      updatedAt: data.updatedAt || new Date(),
    });
  }

  async save(order: Order): Promise<Order> {
    const data = order.toJSON();
    const { id, ...rest } = data;

    let doc: IOrderDocument | null = null;
    if (id && Types.ObjectId.isValid(id)) {
      // Defense-in-depth: strip immutable financial/origin fields on existing order updates
      // so ordinary status, fulfillment, tracking, and payment updates can never overwrite them.
      const {
        orderNumber: _orderNumber,
        userId: _userId,
        couponId: _couponId,
        subtotal: _subtotal,
        discount: _discount,
        shippingCharge: _shippingCharge,
        tax: _tax,
        totalAmount: _totalAmount,
        paymentMethod: _paymentMethod,
        items: _items,
        pricingSnapshot: _pricingSnapshot,
        ...mutableFields
      } = rest;
      doc = await OrderModel.findByIdAndUpdate(id, { $set: mutableFields }, { new: true }).exec();
      if (!doc) throw new Error('Order not found in database');
    } else {
      const created = new OrderModel(rest);
      doc = await created.save();
    }

    return this.toDomain(doc);
  }

  async findById(id: string): Promise<Order | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await OrderModel.findById(id).exec();
    if (!doc) return null;
    return this.toDomain(doc);
  }

  async findByOrderNumber(orderNumber: string): Promise<Order | null> {
    const doc = await OrderModel.findOne({ orderNumber }).exec();
    if (!doc) return null;
    return this.toDomain(doc);
  }

  async findByUserId(userId: string, query: any = {}): Promise<{ data: Order[]; total: number }> {
    const filter: any = { userId };
    if (query.status && query.status !== 'ALL') {
      filter.orderStatus = query.status.toUpperCase();
    }

    // Exclude incomplete online checkout sessions that were never paid
    filter.$nor = filter.$nor || [];
    filter.$nor.push({ paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' });

    const limit = Math.min(Math.max(parseInt(query.limit) || 10, 1), 100);
    const page = Math.max(parseInt(query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      OrderModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      OrderModel.countDocuments(filter).exec(),
    ]);

    return {
      data: docs.map((doc) => this.toDomain(doc)),
      total,
    };
  }

  async findAllOrders(query: any = {}): Promise<{ data: Order[]; total: number }> {
    const filter: any = {};
    if (query.status && query.status !== 'ALL') {
      filter.orderStatus = String(query.status).toUpperCase();
    }
    if (query.paymentStatus && query.paymentStatus !== 'ALL') {
      filter.paymentStatus = String(query.paymentStatus).toUpperCase();
    }
    if (query.userId) {
      filter.userId = query.userId;
    }
    // E-Commerce Rule: Incomplete/abandoned online payment sessions that were never paid
    // should not appear in the active order list as placed orders
    if (!query.paymentStatus && !query.includePendingPayment) {
      filter.$nor = filter.$nor || [];
      filter.$nor.push({ paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' });
    }
    if (query.search && typeof query.search === 'string') {
      const trimmed = query.search.trim();
      if (trimmed.length > 0) {
        const cleanSearch = escapeRegex(trimmed.slice(0, 100));
        filter.$or = [
          { orderNumber: { $regex: cleanSearch, $options: 'i' } },
          { 'shippingAddress.fullName': { $regex: cleanSearch, $options: 'i' } },
          { 'shippingAddress.phone': { $regex: cleanSearch, $options: 'i' } },
        ];
      }
    }

    const maxLimit = query.isAdmin ? 500 : 100;
    const limit = Math.min(Math.max(parseInt(query.limit) || 20, 1), maxLimit);
    const page = Math.max(parseInt(query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      OrderModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).maxTimeMS(5000).exec(),
      OrderModel.countDocuments(filter).maxTimeMS(5000).exec(),
    ]);

    return {
      data: docs.map((doc) => this.toDomain(doc)),
      total,
    };
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const result = await OrderModel.findByIdAndDelete(id).exec();
    return !!result;
  }

  async atomicMarkPaid(orderId: string, paymentId: string, confirmedAt: Date = new Date()): Promise<Order | null> {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const doc = await OrderModel.findOneAndUpdate(
      {
        _id: orderId,
        paymentMethod: { $ne: 'COD' },
        paymentStatus: { $in: ['PENDING', 'FAILED'] },
        orderStatus: { $ne: 'CANCELLED' },
      },
      {
        $set: {
          paymentId,
          paymentStatus: 'PAID',
          confirmedAt,
          updatedAt: new Date(),
        },
      },
      { new: true }
    ).exec();
    return doc ? this.toDomain(doc) : null;
  }

  async atomicMarkPaymentFailed(orderId: string, reason: string, userId?: string): Promise<Order | null> {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const filter: any = {
      _id: orderId,
      paymentMethod: { $ne: 'COD' },
      paymentStatus: 'PENDING',
      orderStatus: 'PLACED',
    };
    if (userId) filter.userId = userId;

    const doc = await OrderModel.findOneAndUpdate(
      filter,
      {
        $set: {
          paymentStatus: 'FAILED',
          orderStatus: 'CANCELLED',
          cancelledReason: reason,
          cancelledAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { new: true }
    ).exec();
    return doc ? this.toDomain(doc) : null;
  }

  async atomicCancelOrder(
    orderId: string,
    params: { reason: string; bankDetails?: any; isAdmin?: boolean }
  ): Promise<Order | null> {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const disallowed = params.isAdmin
      ? ['DELIVERED', 'CANCELLED', 'RETURNED']
      : ['PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'RETURNED'];

    const existing = await OrderModel.findById(orderId).select('paymentStatus').lean().exec();
    if (!existing) return null;

    const updateSet: any = {
      orderStatus: 'CANCELLED',
      cancelledReason: params.reason || 'No reason provided',
      cancelledAt: new Date(),
      updatedAt: new Date(),
    };
    if (params.bankDetails) {
      updateSet.cancellationBankDetails = { ...params.bankDetails };
    }
    if (existing.paymentStatus === 'PAID') {
      updateSet.paymentStatus = 'REFUND_PROCESSING';
    }

    const doc = await OrderModel.findOneAndUpdate(
      { _id: orderId, orderStatus: { $nin: disallowed } },
      { $set: updateSet },
      { new: true }
    ).exec();
    return doc ? this.toDomain(doc) : null;
  }

  /**
   * Atomically reserves refund amount on the Order document (single-document WiredTiger atomic).
   * Safe on standalone MongoDB without multi-document transactions.
   *
   * When `meta.reservationKey` is provided:
   * - Prevents duplicate reservation for the same operation/retry.
   * - If a prior process crashed after reserving on Order and before persisting Refund,
   *   a retry with the same `reservationKey` and matching amount reuses the existing reservation
   *   without incrementing `reservedRefundAmount` a second time.
   */
  async atomicReserveRefundAmount(
    orderId: string,
    amount: number,
    meta?: { reservationKey?: string; returnId?: string | null; fencingToken?: string; leaseTtlMs?: number }
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(orderId) || !Number.isFinite(amount) || amount <= 0) return false;
    const roundedAmount = Number(amount.toFixed(2));
    const reservationKey = meta?.reservationKey;
    const expectedReturnId = meta?.returnId ?? null;
    const fencingToken = meta?.fencingToken ?? crypto.randomUUID();
    const leaseTtlMs = meta?.leaseTtlMs ?? 30000;
    const leaseExpiresAt = new Date(Date.now() + leaseTtlMs);

    const filter: any = {
      _id: orderId,
      paymentStatus: { $in: ['PAID', 'PARTIALLY_REFUNDED', 'REFUND_PROCESSING'] },
      $expr: {
        $lte: [
          {
            $round: [
              {
                $add: [
                  { $ifNull: ['$refundedAmount', 0] },
                  { $ifNull: ['$reservedRefundAmount', 0] },
                  roundedAmount,
                ],
              },
              2,
            ],
          },
          '$totalAmount',
        ],
      },
    };

    const update: any = {
      $inc: { reservedRefundAmount: roundedAmount },
      $set: { updatedAt: new Date() },
    };

    if (reservationKey) {
      filter['activeRefundReservations.reservationKey'] = { $ne: reservationKey };
      update.$push = {
        activeRefundReservations: {
          reservationKey,
          amount: roundedAmount,
          returnId: expectedReturnId,
          fencingToken,
          status: 'ACTIVE',
          leaseExpiresAt,
          recoveryToken: null,
          createdAt: new Date(),
        },
      };
    }

    const doc = await OrderModel.findOneAndUpdate(filter, update, { new: true }).exec();
    if (doc) return true;

    if (reservationKey) {
      // Reuse ONLY if the existing reservation matches orderId, reservationKey, amount, AND returnId,
      // and is still in ACTIVE state (not RECOVERING). Atomically refresh fencingToken + leaseExpiresAt.
      const refreshed = await OrderModel.findOneAndUpdate(
        {
          _id: orderId,
          paymentStatus: { $in: ['PAID', 'PARTIALLY_REFUNDED', 'REFUND_PROCESSING'] },
          activeRefundReservations: {
            $elemMatch: {
              reservationKey,
              amount: roundedAmount,
              returnId: expectedReturnId,
              status: 'ACTIVE',
            },
          },
        },
        {
          $set: {
            'activeRefundReservations.$.fencingToken': fencingToken,
            'activeRefundReservations.$.leaseExpiresAt': leaseExpiresAt,
            updatedAt: new Date(),
          },
        },
        { new: true }
      ).exec();
      if (refreshed) {
        return true;
      }
    }

    return false;
  }

  /**
   * Atomically fences and promotes an ACTIVE reservation to PERSISTED after Refund creation.
   * Returns false if the lease expired or recovery claimed/released the reservation.
   */
  async atomicConfirmRefundReservation(
    orderId: string,
    reservationKey: string,
    fencingToken: string
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(orderId) || !reservationKey || !fencingToken) return false;
    const now = new Date();
    const doc = await OrderModel.findOneAndUpdate(
      {
        _id: orderId,
        activeRefundReservations: {
          $elemMatch: {
            reservationKey,
            fencingToken,
            $or: [
              { status: 'PERSISTED' },
              { status: 'ACTIVE', leaseExpiresAt: { $gt: now } },
            ],
          },
        },
      },
      {
        $set: {
          'activeRefundReservations.$.status': 'PERSISTED',
          'activeRefundReservations.$.recoveryToken': null,
          updatedAt: now,
        },
      },
      { new: true }
    ).exec();
    return Boolean(doc);
  }

  /**
   * Atomically releases a refund reservation ONLY after a definitive non-ambiguous failure.
   */
  async atomicReleaseRefundReservation(orderId: string, amount: number, reservationKey?: string): Promise<void> {
    if (!Types.ObjectId.isValid(orderId) || !Number.isFinite(amount) || amount <= 0) return;
    const roundedAmount = Number(amount.toFixed(2));
    const filter: any = {
      _id: orderId,
      reservedRefundAmount: { $gte: roundedAmount },
    };
    const update: any = {
      $inc: { reservedRefundAmount: -roundedAmount },
      $set: { updatedAt: new Date() },
    };
    if (reservationKey) {
      filter.activeRefundReservations = {
        $elemMatch: {
          reservationKey,
          amount: roundedAmount,
          status: { $in: ['ACTIVE', 'PERSISTED'] },
        },
      };
      update.$pull = { activeRefundReservations: { reservationKey } };
    }
    await OrderModel.findOneAndUpdate(filter, update).exec();
  }

  /**
   * Atomically transfers a completed refund from `reservedRefundAmount` to `refundedAmount`
   * ONLY if a matching active/persisted reservation exists with the exact amount and key.
   */
  async atomicCompleteRefundReservation(
    orderId: string,
    amount: number,
    reservationKey?: string
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(orderId) || !Number.isFinite(amount) || amount <= 0) return false;
    const roundedAmount = Number(amount.toFixed(2));
    const filter: any = {
      _id: orderId,
      reservedRefundAmount: { $gte: roundedAmount },
    };
    const update: any = {
      $inc: {
        reservedRefundAmount: -roundedAmount,
        refundedAmount: roundedAmount,
      },
      $set: { updatedAt: new Date() },
    };
    if (reservationKey) {
      filter.activeRefundReservations = {
        $elemMatch: {
          reservationKey,
          amount: roundedAmount,
          status: { $in: ['ACTIVE', 'PERSISTED'] },
        },
      };
      update.$pull = { activeRefundReservations: { reservationKey } };
    }
    const doc = await OrderModel.findOneAndUpdate(filter, update, { new: true }).exec();
    return Boolean(doc);
  }

  /**
   * Two-phase fenced orphan recovery:
   * 1. Atomically claims expired ACTIVE reservations into RECOVERING with a unique recoveryToken.
   *    (Cannot touch PERSISTED reservations or race with another recovery worker.)
   * 2. Re-checks RefundModel: if a Refund exists, promotes RECOVERING -> PERSISTED; otherwise
   *    atomically releases the reservation ONLY if recoveryToken still matches.
   */
  async reconcileOrphanedRefundReservations(
    orderId: string,
    options?: { orphanTtlMs?: number }
  ): Promise<{ recoveredCount: number; recoveredAmount: number }> {
    if (!Types.ObjectId.isValid(orderId)) return { recoveredCount: 0, recoveredAmount: 0 };
    const doc = await OrderModel.findById(orderId).select('activeRefundReservations').lean().exec();
    const reservations = doc?.activeRefundReservations ?? [];
    if (reservations.length === 0) return { recoveredCount: 0, recoveredAmount: 0 };

    let recoveredCount = 0;
    let recoveredAmount = 0;
    const now = Date.now();
    const overrideTtl = options?.orphanTtlMs;

    for (const res of reservations) {
      if (res.status && res.status !== 'ACTIVE') continue;

      const leaseTime = res.leaseExpiresAt
        ? new Date(res.leaseExpiresAt).getTime()
        : new Date(res.createdAt).getTime() + 30000;
      const isExpired =
        overrideTtl !== undefined
          ? now - new Date(res.createdAt).getTime() >= overrideTtl
          : now >= leaseTime;
      if (!isExpired) continue;

      const recoveryToken = crypto.randomUUID();
      const claimFilter: any = {
        _id: orderId,
        activeRefundReservations: {
          $elemMatch: {
            reservationKey: res.reservationKey,
            status: 'ACTIVE',
            ...(overrideTtl === undefined ? { leaseExpiresAt: { $lte: new Date(now) } } : {}),
          },
        },
      };

      const claimed = await OrderModel.findOneAndUpdate(
        claimFilter,
        {
          $set: {
            'activeRefundReservations.$.status': 'RECOVERING',
            'activeRefundReservations.$.recoveryToken': recoveryToken,
            updatedAt: new Date(),
          },
        },
        { new: true }
      ).exec();

      if (!claimed) {
        // Either another recovery worker claimed it, or original worker promoted it to PERSISTED
        continue;
      }

      const orFilters: any[] = [{ reservationKey: res.reservationKey }];
      if (res.returnId) {
        orFilters.push({
          returnId: res.returnId,
          status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
        });
      }

      const matchingRefund = await RefundModel.findOne({ $or: orFilters })
        .select('_id status')
        .lean()
        .exec();

      if (matchingRefund && ['PENDING', 'PROCESSING', 'COMPLETED'].includes(matchingRefund.status)) {
        // A valid Refund document exists -> promote RECOVERING -> PERSISTED instead of releasing
        await OrderModel.findOneAndUpdate(
          {
            _id: orderId,
            activeRefundReservations: {
              $elemMatch: {
                reservationKey: res.reservationKey,
                status: 'RECOVERING',
                recoveryToken,
              },
            },
          },
          {
            $set: {
              'activeRefundReservations.$.status': 'PERSISTED',
              'activeRefundReservations.$.recoveryToken': null,
              updatedAt: new Date(),
            },
          }
        ).exec();
        continue;
      }

      const roundedAmount = Number(Number(res.amount).toFixed(2));
      const released = await OrderModel.findOneAndUpdate(
        {
          _id: orderId,
          reservedRefundAmount: { $gte: roundedAmount },
          activeRefundReservations: {
            $elemMatch: {
              reservationKey: res.reservationKey,
              status: 'RECOVERING',
              recoveryToken,
            },
          },
        },
        {
          $inc: { reservedRefundAmount: -roundedAmount },
          $pull: { activeRefundReservations: { reservationKey: res.reservationKey } },
          $set: { updatedAt: new Date() },
        },
        { new: true }
      ).exec();

      if (released) {
        recoveredCount += 1;
        recoveredAmount = Number((recoveredAmount + roundedAmount).toFixed(2));
      }
    }

    return { recoveredCount, recoveredAmount };
  }
}
