/**
 * @file return.use-cases.ts
 * @layer Application › Use Cases
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
} from '@core/application/errors/application.error';
import { NotFoundError } from '@core/domain/errors/not-found.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { IReturnRepository } from '../../domain/repositories/return.repository.interface';
import { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import { IInventoryRepository } from '../../../inventory/domain/repositories/inventory.repository.interface';
import { IStockLogRepository } from '../../../inventory/domain/repositories/stock-log.repository.interface';
import { IProductVariantRepository } from '../../../products/domain/repositories/product-variant.repository.interface';
import { Return } from '../../domain/entities/return.entity';
import { Inventory } from '../../../inventory/domain/entities/inventory.entity';
import { StockLog } from '../../../inventory/domain/entities/stock-log.entity';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';
import { AuditAction } from '../../../audit-logs/domain/entities/audit-log.entity';
import { WarehouseService } from '../../../settings/application/services/warehouse.service';
import { NotificationService } from '../../../notifications/application/services/notification.service';
import { UserModel } from '../../../users/infrastructure/models/user.model';
import { SettingsModel } from '../../../settings/infrastructure/models/settings.model';
import { ShiprocketService } from '../../../shipments/infrastructure/services/shiprocket.service';
import { InvoiceService } from '../../../invoices/application/services/invoice.service';
import { logger } from '@shared/logger/logger';
import { resolveOrderWeightKg } from '../../../shipments/application/utils/shipment-weight.util';
import { IPaymentRepository, IRefundRepository } from '../../../payments/domain/repositories/payment.repository.interface';
import { Refund } from '../../../payments/domain/entities/payment.entity';
import { RazorpayService } from '../../../payments/infrastructure/services/razorpay.service';
import {
  isAmbiguousGatewayError,
  findMatchingGatewayRefund,
} from '../../../payments/application/use-cases/refund.use-cases';
import {
  calculateReturnRefundAmount,
  findOrderItem,
} from '../../../orders/application/services/refund-calculator';
import {
  CreateReturnRequestDTO,
  SubmitReturnShipmentRequestDTO,
  RejectReturnRequestDTO,
  SchedulePickupRequestDTO,
  InspectReturnRequestDTO,
  ProcessRefundRequestDTO,
  ReturnResponseDTO,
} from '../dtos/return.dto';

export function mapToReturnResponseDTO(returnEntity: Return): ReturnResponseDTO {
  return {
    id: returnEntity.id,
    orderId: returnEntity.orderId,
    orderItemId: returnEntity.orderItemId,
    userId: returnEntity.userId,
    quantity: returnEntity.quantity,
    reason: returnEntity.reason,
    customerNote: returnEntity.customerNote,
    images: returnEntity.images,
    status: returnEntity.status,
    inspectionResult: returnEntity.inspectionResult,
    rejectionReason: returnEntity.rejectionReason,
    courierTrackingNumber: returnEntity.courierTrackingNumber,
    courierName: returnEntity.courierName,
    customerShippedAt: returnEntity.customerShippedAt,
    refundBankDetails: returnEntity.refundBankDetails,
    refundId: returnEntity.refundId,
    refundAmount: returnEntity.refundAmount,
    refundMethod: returnEntity.refundMethod,
    refundTransactionId: returnEntity.refundTransactionId,
    approvedAt: returnEntity.approvedAt,
    receivedAt: returnEntity.receivedAt,
    inspectedAt: returnEntity.inspectedAt,
    refundedAt: returnEntity.refundedAt,
    pickupDate: returnEntity.pickupDate,
    pickupTimeSlot: returnEntity.pickupTimeSlot,
    pickupAgentName: returnEntity.pickupAgentName,
    pickupAgentPhone: returnEntity.pickupAgentPhone,
    createdAt: returnEntity.createdAt,
    updatedAt: returnEntity.updatedAt,
  };
}

export class CreateReturnUseCase implements IUseCase<{ userId: string; data: CreateReturnRequestDTO }, ReturnResponseDTO> {
  constructor(
    private readonly returnRepo: IReturnRepository,
    private readonly orderRepo: IOrderRepository
  ) {}

  async execute(input: { userId: string; data: CreateReturnRequestDTO }): Promise<ReturnResponseDTO> {
    const { userId, data } = input;

    let order = await this.orderRepo.findById(data.orderId);
    if (!order) order = await this.orderRepo.findByOrderNumber(data.orderId);
    if (!order) throw new Error('Order not found');

    if (order.userId !== userId) {
      throw new Error('Forbidden: You can only request returns for your own orders');
    }

    if (order.orderStatus !== 'DELIVERED') {
      throw new Error(`Cannot request return for order in status: ${order.orderStatus}. Order must be DELIVERED.`);
    }

    // Dynamic Store Policy Enforcement
    let returnsEnabled = true;
    let returnWindowDays = 7;
    let minEvidencePhotos = 3;

    if (mongoose.connection.readyState === 1) {
      try {
        const storeSetting = await SettingsModel.findOne({ key: 'store_config' }).lean();
        if (storeSetting?.value) {
          if (typeof storeSetting.value.returnsEnabled === 'boolean') {
            returnsEnabled = storeSetting.value.returnsEnabled;
          }
          if (typeof storeSetting.value.returnWindowDays === 'number') {
            returnWindowDays = storeSetting.value.returnWindowDays;
          }
          if (typeof storeSetting.value.minEvidencePhotos === 'number') {
            minEvidencePhotos = storeSetting.value.minEvidencePhotos;
          }
        }
      } catch (err) {
        // Fallback to defaults
      }
    }

    if (!returnsEnabled) {
      throw new Error('Returns are currently not being accepted by store administration.');
    }

    const deliveryDate = order.deliveredAt || order.updatedAt || order.placedAt;
    const returnWindowMs = returnWindowDays * 24 * 60 * 60 * 1000;
    const returnDeadline = new Date(deliveryDate.getTime() + returnWindowMs);
    if (new Date().getTime() > returnDeadline.getTime()) {
      throw new Error(
        `Return window expired: The ${returnWindowDays}-day return policy for this order expired on ${returnDeadline.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })}. Returns are no longer accepted.`
      );
    }

    // Dynamic Mandatory Images Validation
    const validImages = Array.isArray(data.images)
      ? data.images.filter((img) => typeof img === 'string' && img.trim().length > 0)
      : [];

    if (validImages.length < minEvidencePhotos) {
      throw new Error(
        `At least ${minEvidencePhotos} photos of the item are mandatory to submit a return request (e.g. front, back, tag/defect). Provided: ${validImages.length}.`
      );
    }

    // Match order item by variantId or id or sku and aggregate existing returns across all item keys
    const item = order.items.find(i => i.variantId === data.orderItemId || i.id === data.orderItemId || i.productId === data.orderItemId);
    if (!item) {
      throw new Error('Selected item was not found in this order');
    }

    const itemKeys = new Set([item.variantId, item.id, item.productId].filter(Boolean));
    let existingReturns = typeof this.returnRepo.findByOrderId === 'function'
      ? await this.returnRepo.findByOrderId(order.id)
      : [];
    if (existingReturns.length === 0) {
      existingReturns = await this.returnRepo.findByOrderItemId(order.id, data.orderItemId);
    }
    const previouslyReturnedQty = existingReturns
      .filter(r => r.status !== 'REJECTED' && (itemKeys.has(r.orderItemId) || r.orderItemId === data.orderItemId))
      .reduce((sum, r) => sum + r.quantity, 0);

    const availableForReturn = item.quantity - previouslyReturnedQty;

    if (!Number.isInteger(data.quantity) || data.quantity <= 0) {
      throw new Error('Return quantity must be greater than zero');
    }

    if (data.quantity > availableForReturn) {
      throw new Error(`Cannot return ${data.quantity} units. Only ${availableForReturn} units available for return.`);
    }

    const returnEntity = Return.create({
      orderId: order.id,
      orderItemId: item.variantId || item.id || data.orderItemId,
      userId,
      quantity: data.quantity,
      reason: data.reason,
      customerNote: data.customerNote,
      images: validImages,
    });

    const saved = await this.returnRepo.save(returnEntity);

    try {
      await AuditLogService.getInstance()?.record({
        actorId: userId,
        actorRole: 'CUSTOMER',
        action: AuditAction.RETURN_CREATED,
        resourceType: 'RETURN',
        resourceId: saved.id,
        description: `Return requested for order #${order.orderNumber} item (${data.quantity} units)`,
        after: { orderId: order.id, quantity: data.quantity, reason: data.reason },
      });
    } catch {}

    // 🔔 Real-time admin notification for return request
    try {
      let customerName = 'A customer';
      if (mongoose.connection.readyState === 1) {
        try {
          const u = await UserModel.findById(userId).select('fullName email').lean();
          if (u?.fullName) customerName = u.fullName as string;
        } catch {}
      }

      await NotificationService.getInstance().notify({
        userId: null,
        type: 'RETURN_REQUEST',
        title: '📦 Return Request Received',
        message: `${customerName} requested a return for order #${order.orderNumber}. Reason: ${data.reason}${data.customerNote ? ` — Note: “${data.customerNote}”` : ''}`,
        metadata: {
          returnId: saved.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerId: userId,
          customerName,
          reason: data.reason,
          customerNote: data.customerNote || null,
          quantity: data.quantity,
        },
      });
    } catch {}

    return mapToReturnResponseDTO(saved);
  }
}

export class GetUserReturnsUseCase implements IUseCase<string, ReturnResponseDTO[]> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(userId: string): Promise<ReturnResponseDTO[]> {
    const returns = await this.returnRepo.findByUserId(userId);
    return returns.map(r => mapToReturnResponseDTO(r));
  }
}

export class GetReturnByIdUseCase implements IUseCase<{ id: string; userId?: string; isAdmin?: boolean }, ReturnResponseDTO> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(input: { id: string; userId?: string; isAdmin?: boolean }): Promise<ReturnResponseDTO> {
    const returnEntity = await this.returnRepo.findById(input.id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    if (!input.isAdmin && (!input.userId || returnEntity.userId !== input.userId)) {
      throw new ForbiddenError('Access denied to this return record');
    }

    return mapToReturnResponseDTO(returnEntity);
  }
}

export class ApproveReturnUseCase implements IUseCase<string | { id: string; actor?: { id?: string; role?: string; email?: string } }, ReturnResponseDTO> {
  constructor(
    private readonly returnRepo: IReturnRepository,
    private readonly orderRepo?: IOrderRepository
  ) {}

  async execute(input: string | { id: string; actor?: { id?: string; role?: string; email?: string } }): Promise<ReturnResponseDTO> {
    const id = typeof input === 'string' ? input : input.id;
    const actor = typeof input === 'string' ? undefined : input.actor;
    const returnEntity = await this.returnRepo.findById(id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    returnEntity.approve();

    // Call Shiprocket Reverse Courier API to schedule pickup from customer doorstep
    let reverseAwb: string | null = null;
    let courierName = 'Shiprocket Reverse Express';
    let reverseShipmentId: number | null = null;
    let pickupNotice: string | undefined = undefined;
    const scheduledPickupDate = new Date(Date.now() + 24 * 60 * 60 * 1000);

    if (this.orderRepo) {
      try {
        let order = await this.orderRepo.findById(returnEntity.orderId);
        if (!order) order = await this.orderRepo.findByOrderNumber(returnEntity.orderId);
        if (order) {
          const item =
            order.items.find((i) => i.variantId === returnEntity.orderItemId || (i as any).id === returnEntity.orderItemId || i.productId === returnEntity.orderItemId) ||
            order.items[0];

          let storeSetting: any = null;
          try {
            storeSetting = await SettingsModel.findOne({ key: 'store_config' }).lean();
          } catch {}

          const usePrimaryWarehouse = storeSetting?.value?.returnUsePrimaryWarehouse !== false;
          let warehouseAddress: {
            name: string;
            phone: string;
            address: string;
            address2?: string;
            city: string;
            state: string;
            postalCode: string;
          };

          if (!usePrimaryWarehouse) {
            const customReturn = storeSetting?.value?.returnPickupAddress;
            const customPhone = String(customReturn?.contactPhone || '').replace(/\D/g, '').slice(-10);
            if (
              !customReturn ||
              !String(customReturn.contactPerson || customReturn.companyName || '').trim() ||
              !String(customReturn.addressLine1 || '').trim() ||
              !String(customReturn.city || '').trim() ||
              !String(customReturn.state || '').trim() ||
              !/^[1-9][0-9]{5}$/.test(String(customReturn.postalCode || '').trim()) ||
              !/^[6-9][0-9]{9}$/.test(customPhone)
            ) {
              console.warn('[Return Approval] Reverse pickup blocked: custom return pickup address is incomplete');
              throw new ValidationError(
                'A valid custom return pickup address must be configured in Store Settings before approving reverse pickup.'
              );
            }
            warehouseAddress = {
              name: String(customReturn.contactPerson || customReturn.companyName).trim(),
              phone: customPhone,
              address: String(customReturn.addressLine1).trim(),
              address2: String(customReturn.addressLine2 || '').trim(),
              city: String(customReturn.city).trim(),
              state: String(customReturn.state).trim(),
              postalCode: String(customReturn.postalCode).trim(),
            };
          } else {
            const primaryWarehouse = await WarehouseService.getActivePrimaryWarehouse();
            if (
              !primaryWarehouse ||
              !primaryWarehouse.addressLine1?.trim() ||
              !primaryWarehouse.city?.trim() ||
              !primaryWarehouse.state?.trim() ||
              !/^[1-9][0-9]{5}$/.test(String(primaryWarehouse.postalCode || '').trim())
            ) {
              console.warn('[Return Approval] Reverse pickup blocked: no active primary warehouse is configured');
              throw new ValidationError(
                'A valid active primary pickup warehouse must be configured in Store Settings before approving reverse pickup.'
              );
            }
            warehouseAddress = {
              name: primaryWarehouse.contactPerson || primaryWarehouse.companyName,
              phone: primaryWarehouse.contactPhone,
              address: primaryWarehouse.addressLine1,
              address2: primaryWarehouse.addressLine2 || '',
              city: primaryWarehouse.city,
              state: primaryWarehouse.state,
              postalCode: primaryWarehouse.postalCode,
            };
          }

          const shiprocket = ShiprocketService.getInstance();
          const returnWeightKg = await resolveOrderWeightKg([
            {
              variantId: item?.variantId,
              quantity: returnEntity.quantity || 1,
              weight: item?.weight ?? null,
            },
          ]);
          const srResult = await shiprocket.createAndAssignReturnOrder({
            orderNumber: order.orderNumber,
            orderDate: order.placedAt || new Date(),
            warehouseAddress,
            customerAddress: {
              name: order.shippingAddress.fullName,
              phone: order.shippingAddress.phone,
              address: order.shippingAddress.streetAddress,
              address2: order.shippingAddress.addressLine2 || '',
              city: order.shippingAddress.city,
              state: order.shippingAddress.state,
              postalCode: order.shippingAddress.postalCode,
              email: (order as any).customer?.email || 'customer@yox.com',
            },
            items: [
              {
                name: item?.productName || 'Return Item',
                sku: item?.sku || 'SKU-RET',
                units: returnEntity.quantity || 1,
                selling_price: item?.unitPrice || 100,
                reason: returnEntity.reason,
              },
            ],
            subtotal: (item?.unitPrice || 100) * (returnEntity.quantity || 1),
            weight: returnWeightKg,
          });

          reverseShipmentId = srResult.returnShipmentId || null;
          reverseAwb = srResult.awbCode || (reverseShipmentId ? `SR-RET-${reverseShipmentId}` : `SR-REV-${returnEntity.id.substring(0, 8).toUpperCase()}`);
          courierName = srResult.courierName || 'Shiprocket Reverse Express';
          pickupNotice = srResult.notice;

          returnEntity.schedulePickup({
            pickupDate: scheduledPickupDate,
            courierTrackingNumber: reverseAwb,
            courierName,
            pickupTimeSlot: '10:00 AM - 06:00 PM',
          });
        }
      } catch (srErr: any) {
        if (srErr instanceof ValidationError) {
          throw srErr;
        }
        console.warn('[Shiprocket Return] Reverse pickup booking fallback:', srErr.message);
        reverseAwb = `SR-REV-${returnEntity.id.substring(0, 8).toUpperCase()}`;
        returnEntity.schedulePickup({
          pickupDate: scheduledPickupDate,
          courierTrackingNumber: reverseAwb,
          courierName: 'Shiprocket Reverse Express',
          pickupTimeSlot: '10:00 AM - 06:00 PM',
        });
      }
    }

    const saved = await this.returnRepo.save(returnEntity);

    try {
      let actorId = actor?.id || 'SYSTEM';
      let actorRole = actor?.role ? actor.role.toUpperCase() : 'ADMIN';
      let actorName: string | null = null;
      let actorEmail: string | null = actor?.email || null;

      if (actorId && actorId !== 'SYSTEM' && actorId.length === 24) {
        try {
          const u = await UserModel.findById(actorId).select('fullName email roleId').lean();
          if (u) {
            actorName = u.fullName;
            actorEmail = actorEmail || u.email;
            if ((u as any).role) actorRole = (u as any).role.toUpperCase();
          }
        } catch {}
      }

      await AuditLogService.getInstance()?.record({
        actorId,
        actorRole,
        actorName,
        actorEmail,
        action: AuditAction.RETURN_APPROVED,
        resourceType: 'RETURN',
        resourceId: saved.id,
        description: `Return #${saved.id.substring(0, 8)} approved and reverse pickup scheduled by ${actorName || actorRole}${reverseAwb ? ` (AWB: ${reverseAwb})` : ''}${pickupNotice ? ` [Notice: ${pickupNotice}]` : ''}`,
        after: { status: saved.status, reverseAwb, pickupNotice },
      });

      // Notify customer that courier agent will pick up from doorstep
      await NotificationService.getInstance().notify({
        userId: saved.userId,
        type: 'RETURN_REQUEST',
        title: '🚚 Return Approved & Doorstep Pickup Scheduled',
        message: `Your return request #${saved.id.substring(0, 8)} has been approved! Shiprocket courier will collect the package from your doorstep.`,
        metadata: {
          returnId: saved.id,
          orderId: saved.orderId,
          status: saved.status,
          reverseAwb,
        },
      });
    } catch {}

    return mapToReturnResponseDTO(saved);
  }
}

export class RejectReturnUseCase implements IUseCase<{ id: string; data: RejectReturnRequestDTO; actor?: { id?: string; role?: string; email?: string } }, ReturnResponseDTO> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(input: { id: string; data: RejectReturnRequestDTO; actor?: { id?: string; role?: string; email?: string } }): Promise<ReturnResponseDTO> {
    const returnEntity = await this.returnRepo.findById(input.id);
    if (!returnEntity) throw new Error('Return record not found');

    returnEntity.reject(input.data?.reason);
    const saved = await this.returnRepo.save(returnEntity);

    try {
      let actorId = input.actor?.id || 'SYSTEM';
      let actorRole = input.actor?.role ? input.actor.role.toUpperCase() : 'ADMIN';
      let actorName: string | null = null;
      let actorEmail: string | null = input.actor?.email || null;

      if (actorId && actorId !== 'SYSTEM' && actorId.length === 24) {
        try {
          const u = await UserModel.findById(actorId).select('fullName email roleId').lean();
          if (u) {
            actorName = u.fullName;
            actorEmail = actorEmail || u.email;
            if ((u as any).role) actorRole = (u as any).role.toUpperCase();
          }
        } catch {}
      }

      await AuditLogService.getInstance()?.record({
        actorId,
        actorRole,
        actorName,
        actorEmail,
        action: AuditAction.RETURN_REJECTED,
        resourceType: 'RETURN',
        resourceId: saved.id,
        description: `Return #${saved.id.substring(0, 8)} rejected by ${actorName || actorRole}. Reason: ${input.data?.reason || 'Rejected'}`,
        after: { status: 'REJECTED', rejectionReason: input.data?.reason },
      });
    } catch {}

    return mapToReturnResponseDTO(saved);
  }
}

export class SubmitReturnShipmentUseCase implements IUseCase<{ id: string; userId: string; data: SubmitReturnShipmentRequestDTO }, ReturnResponseDTO> {
  constructor(
    private readonly returnRepo: IReturnRepository
  ) {}

  async execute(input: { id: string; userId: string; data: SubmitReturnShipmentRequestDTO }): Promise<ReturnResponseDTO> {
    const { id, userId, data } = input;
    const returnEntity = await this.returnRepo.findById(id);
    if (!returnEntity) throw new NotFoundError('Return request not found');

    if (returnEntity.userId !== userId) {
      throw new ForbiddenError('Forbidden: You can only submit shipment details for your own return requests');
    }

    const tracking = (data.courierTrackingNumber || data.trackingNumber || '').trim();
    const accHolder = (data.bankDetails?.accountHolderName || data.accountHolderName || '').trim();
    const accNum = (data.bankDetails?.accountNumber || data.accountNumber || '').trim();
    const ifsc = (data.bankDetails?.ifscCode || data.ifscCode || '').trim().toUpperCase();
    const bank = (data.bankDetails?.bankName || data.bankName || '').trim() || undefined;

    returnEntity.submitCustomerShipment({
      courierTrackingNumber: tracking,
      courierName: data.courierName || 'India Post',
      refundBankDetails: {
        accountHolderName: accHolder,
        accountNumber: accNum,
        ifscCode: ifsc,
        bankName: bank,
      },
    });

    const saved = await this.returnRepo.save(returnEntity);

    try {
      await AuditLogService.getInstance()?.record({
        actorId: userId,
        actorRole: 'CUSTOMER',
        action: AuditAction.RETURN_SHIPPED,
        resourceType: 'RETURN',
        resourceId: saved.id,
        description: `Customer submitted return shipment via ${data.courierName || 'Courier'} with tracking #${tracking}`,
        after: { status: 'RETURN_SHIPPED', trackingNumber: tracking },
      });
    } catch {}

    try {
      let customerName = 'Customer';
      try {
        const u = await UserModel.findById(userId).select('fullName email').lean();
        if (u?.fullName) customerName = u.fullName as string;
      } catch {}

      await NotificationService.getInstance().notify({
        userId: null,
        type: 'RETURN_REQUEST',
        title: '📦 Return Package Dispatched by Customer',
        message: `${customerName} dispatched return package for return #${saved.id.substring(0, 8)} with consignment #${tracking}`,
        metadata: {
          returnId: saved.id,
          orderId: saved.orderId,
          trackingNumber: tracking,
          courierName: data.courierName || 'India Post',
        },
      });
    } catch {}

    return mapToReturnResponseDTO(saved);
  }
}

export class ScheduleReturnPickupUseCase implements IUseCase<{ id: string; data: SchedulePickupRequestDTO }, ReturnResponseDTO> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(input: { id: string; data: SchedulePickupRequestDTO }): Promise<ReturnResponseDTO> {
    const returnEntity = await this.returnRepo.findById(input.id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    const pickupDate = input.data?.pickupDate ? new Date(input.data.pickupDate) : new Date(Date.now() + 24 * 60 * 60 * 1000);
    returnEntity.schedulePickup({
      pickupDate,
      pickupTimeSlot: input.data?.pickupTimeSlot,
      pickupAgentName: input.data?.pickupAgentName,
      pickupAgentPhone: input.data?.pickupAgentPhone,
    });
    const saved = await this.returnRepo.save(returnEntity);
    return mapToReturnResponseDTO(saved);
  }
}

export class ReceiveReturnUseCase implements IUseCase<string, ReturnResponseDTO> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(id: string): Promise<ReturnResponseDTO> {
    const returnEntity = await this.returnRepo.findById(id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    returnEntity.markReceived();
    const saved = await this.returnRepo.save(returnEntity);
    return mapToReturnResponseDTO(saved);
  }
}

export class InspectReturnUseCase implements IUseCase<{ id: string; data: InspectReturnRequestDTO }, ReturnResponseDTO> {
  constructor(
    private readonly returnRepo: IReturnRepository,
    private readonly orderRepo: IOrderRepository,
    private readonly variantRepo: IProductVariantRepository,
    private readonly inventoryRepo: IInventoryRepository,
    private readonly stockLogRepo: IStockLogRepository
  ) {}

  async execute(input: { id: string; data: InspectReturnRequestDTO }): Promise<ReturnResponseDTO> {
    const returnEntity = await this.returnRepo.findById(input.id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    const inspectionResult = input.data?.inspectionResult;
    if (inspectionResult !== 'RESELLABLE' && inspectionResult !== 'DAMAGED') {
      throw new ValidationError('inspectionResult must be either RESELLABLE or DAMAGED');
    }

    returnEntity.inspect(inspectionResult);
    const savedReturn = await this.returnRepo.save(returnEntity);

    // Order reference
    const order = await this.orderRepo.findById(returnEntity.orderId);

    // Update inventory based on inspection condition
    const variantId = returnEntity.orderItemId;
    const inventory = await this.inventoryRepo.findByVariantId(variantId);
    const variant = await this.variantRepo.findById(variantId);

    if (input.data.inspectionResult === 'RESELLABLE') {
      if (variant) {
        variant.increaseStock(returnEntity.quantity);
        await this.variantRepo.save(variant);
      }
      if (inventory) {
        const prevAvail = inventory.availableStock;
        const newAvail = prevAvail + returnEntity.quantity;
        const updatedInv = Inventory.reconstitute({
          ...inventory.toJSON(),
          availableStock: newAvail,
          updatedAt: new Date(),
        });
        const savedInv = await this.inventoryRepo.save(updatedInv);

        const log = StockLog.create({
          inventoryId: savedInv.id,
          type: 'IN',
          amount: returnEntity.quantity,
          previousStock: prevAvail,
          newStock: newAvail,
          reason: 'Customer return received - resellable condition',
          reference: order ? order.orderNumber : returnEntity.orderId,
        });
        await this.stockLogRepo.save(log);
      }
    } else if (input.data.inspectionResult === 'DAMAGED') {
      if (inventory) {
        const prevDamaged = inventory.damagedStock || 0;
        const newDamaged = prevDamaged + returnEntity.quantity;
        const updatedInv = Inventory.reconstitute({
          ...inventory.toJSON(),
          damagedStock: newDamaged,
          updatedAt: new Date(),
        });
        const savedInv = await this.inventoryRepo.save(updatedInv);

        const log = StockLog.create({
          inventoryId: savedInv.id,
          type: 'IN',
          amount: returnEntity.quantity,
          previousStock: inventory.availableStock,
          newStock: inventory.availableStock,
          reason: 'Customer return received - damaged condition',
          reference: order ? order.orderNumber : returnEntity.orderId,
        });
        await this.stockLogRepo.save(log);
      }
    }

    return mapToReturnResponseDTO(savedReturn);
  }
}

export class ProcessRefundDirectUseCase implements IUseCase<{ id: string; data?: ProcessRefundRequestDTO; actor?: { id?: string; role?: string; email?: string } }, ReturnResponseDTO> {
  private readonly razorpayService: RazorpayService;

  constructor(
    private readonly returnRepo: IReturnRepository,
    private readonly orderRepo?: IOrderRepository,
    private readonly paymentRepo?: IPaymentRepository,
    private readonly refundRepo?: IRefundRepository,
    razorpayService?: RazorpayService
  ) {
    this.razorpayService = razorpayService ?? new RazorpayService();
  }

  async execute(input: { id: string; data?: ProcessRefundRequestDTO; actor?: { id?: string; role?: string; email?: string } }): Promise<ReturnResponseDTO> {
    const { id, data, actor } = input;
    const returnEntity = await this.returnRepo.findById(id);
    if (!returnEntity) throw new NotFoundError('Return record not found');

    if (returnEntity.status === 'REFUNDED') {
      return mapToReturnResponseDTO(returnEntity);
    }

    const validStatuses = ['REFUND_PENDING', 'INSPECTED', 'RECEIVED', 'APPROVED', 'RETURN_SHIPPED', 'PICKUP_SCHEDULED'];
    if (!validStatuses.includes(returnEntity.status)) {
      throw new ConflictError(`Cannot issue refund for return in status: ${returnEntity.status}`);
    }

    // 0. Check idempotency / in-progress lock on Return's refund record
    const existingReturnRefund = this.refundRepo ? await this.refundRepo.findByReturnId(returnEntity.id) : null;
    if (existingReturnRefund?.status === 'PROCESSING') {
      throw new ConflictError('A refund for this return is already being processed');
    }
    if (existingReturnRefund?.status === 'COMPLETED') {
      returnEntity.markRefunded({
        refundId: existingReturnRefund.id,
        refundAmount: existingReturnRefund.amount,
        refundMethod: existingReturnRefund.paymentMethod,
        refundTransactionId: existingReturnRefund.gatewayRefundId || undefined,
      });
      const synced = await this.returnRepo.save(returnEntity);
      return mapToReturnResponseDTO(synced);
    }

    // 1. Order Lookup & Payment Eligibility Enforcement (SEC-HIGH-011)
    if (!this.orderRepo) {
      throw new ApplicationError(
        'Order repository is required to validate refund eligibility',
        'CONFIGURATION_ERROR'
      );
    }
    let order = await this.orderRepo.findById(returnEntity.orderId);
    if (!order) order = await this.orderRepo.findByOrderNumber(returnEntity.orderId);
    if (!order) {
      throw new NotFoundError('Associated order not found');
    }

    if (!['PAID', 'PARTIALLY_REFUNDED', 'REFUND_PROCESSING'].includes(order.paymentStatus)) {
      throw new ConflictError(`Cannot refund an order with payment status "${order.paymentStatus}"`);
    }

    // 2. Remaining Refundable Balance Check (COMPLETED + PROCESSING)
    let remainingRefundable = order.totalAmount;
    if (this.refundRepo) {
      const orderRefunds = await this.refundRepo.findByOrderId(order.id);
      const committed = orderRefunds
        .filter((r) => r.status === 'COMPLETED' || r.status === 'PROCESSING')
        .reduce((sum, r) => sum + r.amount, 0);
      remainingRefundable = Number(Math.max(0, order.totalAmount - committed).toFixed(2));
    }
    if (remainingRefundable <= 0) {
      throw new ConflictError('No refundable balance remaining for this order');
    }

    // 3. Refund Amount Calculation & Balance Cap Enforcement
    let refundAmount = data?.refundAmount;
    if (typeof refundAmount !== 'number' || !Number.isFinite(refundAmount)) {
      const item = findOrderItem(order.items as any[], returnEntity.orderItemId);
      if (!item) {
        throw new ValidationError('Returned item does not match any item in the order');
      }
      const orderReturns = await this.returnRepo.findByOrderId(order.id);
      const otherRefundedQty = orderReturns
        .filter((r) => r.id !== returnEntity.id && r.status === 'REFUNDED')
        .reduce((sum, r) => sum + r.quantity, 0);
      refundAmount = calculateReturnRefundAmount({
        order,
        item,
        quantity: returnEntity.quantity,
        remainingRefundable,
        otherRefundedQty,
      });
    } else {
      refundAmount = Number(refundAmount.toFixed(2));
    }

    if (refundAmount <= 0) {
      throw new ValidationError('Refund amount must be greater than zero');
    }
    if (refundAmount > remainingRefundable) {
      throw new ConflictError(
        `Requested refund ₹${refundAmount} exceeds remaining refundable balance ₹${remainingRefundable}`
      );
    }

    // 4. Payment Lookup
    const payment = this.paymentRepo ? await this.paymentRepo.findByOrderId(order.id) : null;
    const isOnlineOrder = ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(
      String(order.paymentMethod || '').toUpperCase()
    );
    let refundMethod = data?.refundMethod || (isOnlineOrder ? 'Razorpay / Original Payment Method' : 'Bank Transfer (NEFT/IMPS)');

    // 5. Reserve atomic refund balance on Order + persist PROCESSING lock BEFORE calling external Razorpay API
    const reservationKey = `return:${returnEntity.id}`;
    let reservedOnOrder = false;
    const fencingToken = crypto.randomUUID();
    const hasAtomicReserve = typeof this.orderRepo.atomicReserveRefundAmount === 'function';
    const isNewReservation = !existingReturnRefund || existingReturnRefund.status === 'FAILED';

    if (hasAtomicReserve && isNewReservation) {
      const reservedOk = await this.orderRepo.atomicReserveRefundAmount!(
        order.id,
        refundAmount,
        {
          reservationKey,
          returnId: returnEntity.id,
          fencingToken,
        }
      );
      if (!reservedOk) {
        throw new ConflictError(
          `Refund ₹${refundAmount} exceeds remaining refundable balance for this order or another refund is already locked`
        );
      }
      reservedOnOrder = true;
    }

    let lockRefund: Refund | null = null;
    try {
      if (this.refundRepo) {
        if (existingReturnRefund) {
          existingReturnRefund.markProcessing();
          lockRefund = await this.refundRepo.save(existingReturnRefund);
        } else {
          const created = Refund.create({
            paymentId: payment ? payment.id : null,
            orderId: order.id,
            returnId: returnEntity.id,
            amount: refundAmount,
            paymentMethod: refundMethod,
            gatewayRefundId: null,
            status: 'PROCESSING',
            reservationKey,
            fencingToken,
          });
          lockRefund = await this.refundRepo.save(created);
        }
      }
    } catch (persistErr) {
      if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
        await this.orderRepo.atomicReleaseRefundReservation(order.id, refundAmount, reservationKey).catch(() => undefined);
      }
      throw persistErr;
    }

    if (reservedOnOrder && typeof this.orderRepo.atomicConfirmRefundReservation === 'function') {
      const confirmed = await this.orderRepo.atomicConfirmRefundReservation(
        order.id,
        reservationKey,
        fencingToken
      );
      if (!confirmed) {
        if (lockRefund?.id && this.refundRepo) {
          lockRefund.markFailed('Refund reservation lease expired before gateway submission');
          await this.refundRepo.save(lockRefund).catch(() => undefined);
        }
        throw new ConflictError('Refund reservation lock expired before gateway submission. Please retry.');
      }
    }

    // 6. Execute REAL Razorpay Gateway Refund (NEVER fake rfnd_ on failure!)
    let gatewayRefundId = data?.refundTransactionId?.trim() || '';
    let gatewayStatus = 'processed';

    if (isOnlineOrder) {
      const razorpayPaymentId = (order as any).paymentDetails?.razorpayPaymentId || payment?.transactionId || order.paymentId;
      if (!razorpayPaymentId || !razorpayPaymentId.startsWith('pay_')) {
        if (lockRefund && this.refundRepo) {
          lockRefund.markFailed('Missing valid captured Razorpay payment transaction ID');
          await this.refundRepo.save(lockRefund);
        }
        if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
          await this.orderRepo.atomicReleaseRefundReservation(order.id, refundAmount, reservationKey).catch(() => undefined);
        }
        throw new ValidationError('Cannot execute Razorpay refund without a valid captured payment ID');
      }

      try {
        const receipt = `ret_${returnEntity.id.slice(-12)}`;
        const idempotencyKey = `refund_idem_${lockRefund?.id || returnEntity.id}`;
        const rzRefund = await this.razorpayService.createRefund(
          razorpayPaymentId,
          Math.round(refundAmount * 100),
          {
            returnId: returnEntity.id,
            orderId: order.id,
            orderNumber: order.orderNumber,
          },
          receipt,
          idempotencyKey
        );
        gatewayRefundId = rzRefund?.id || '';
        gatewayStatus = String(rzRefund?.status || 'processed').toLowerCase();
        refundMethod = 'Razorpay / Original Payment Method';
      } catch (rzErr: any) {
        let recovered = false;
        if (
          isAmbiguousGatewayError(rzErr) &&
          typeof this.razorpayService.fetchPaymentRefunds === 'function'
        ) {
          try {
            const allRefunds = await this.razorpayService.fetchPaymentRefunds(razorpayPaymentId);
            const matched = findMatchingGatewayRefund(allRefunds, {
              paymentId: razorpayPaymentId,
              refundId: lockRefund?.id || returnEntity.id,
              amountInPaise: Math.round(refundAmount * 100),
              currency: 'INR',
              returnId: returnEntity.id,
              orderId: order.id,
            });
            if (matched && matched.id) {
              gatewayRefundId = String(matched.id).trim();
              gatewayStatus = String(matched.status || 'processed').toLowerCase();
              refundMethod = 'Razorpay / Original Payment Method';
              recovered = true;
            }
          } catch {}
        }

        if (!recovered) {
          if (isAmbiguousGatewayError(rzErr)) {
            if (lockRefund && this.refundRepo) {
              const unresolved = Refund.reconstitute({
                ...lockRefund.toJSON(),
                failureReason: 'GATEWAY_TIMEOUT_PENDING_RECONCILIATION',
                updatedAt: new Date(),
              });
              await this.refundRepo.save(unresolved).catch(() => undefined);
            }
            throw new ConflictError(
              'Payment gateway response timed out. The refund status is UNRESOLVED. A duplicate refund has been blocked to protect against double payouts; it remains in PROCESSING state for reconciliation.'
            );
          }

          if (lockRefund && this.refundRepo) {
            lockRefund.markFailed(rzErr?.message || 'Razorpay refund API error');
            await this.refundRepo.save(lockRefund);
          }
          if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
            await this.orderRepo.atomicReleaseRefundReservation(order.id, refundAmount, reservationKey).catch(() => undefined);
          }
          throw new ApplicationError(
            `Razorpay refund failed: ${rzErr?.message || 'Gateway rejected refund request'}`,
            'RAZORPAY_REFUND_FAILED'
          );
        }
      }

      if (!gatewayRefundId || gatewayStatus === 'failed') {
        if (lockRefund && this.refundRepo) {
          lockRefund.markFailed('Razorpay gateway returned failed refund status');
          await this.refundRepo.save(lockRefund);
        }
        if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
          await this.orderRepo.atomicReleaseRefundReservation(order.id, refundAmount, reservationKey).catch(() => undefined);
        }
        throw new ApplicationError(
          'Razorpay gateway failed to process refund',
          'RAZORPAY_REFUND_FAILED'
        );
      }
    } else if (!gatewayRefundId) {
      gatewayRefundId = `cod_rfnd_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      gatewayStatus = 'processed';
    }

    // Pending async refund from gateway: store gatewayRefundId while keeping PROCESSING (and Return non-REFUNDED)
    if (gatewayStatus === 'pending' || gatewayStatus === 'processing') {
      if (lockRefund && this.refundRepo) {
        const pendingRefund = Refund.reconstitute({
          ...lockRefund.toJSON(),
          gatewayRefundId,
          status: 'PROCESSING',
          updatedAt: new Date(),
        });
        await this.refundRepo.save(pendingRefund);
      }
      return mapToReturnResponseDTO(returnEntity);
    }

    // 7. Mark Refund COMPLETED and update Payment, Order & Return
    let savedRefund: Refund | null = lockRefund;
    if (lockRefund && this.refundRepo) {
      lockRefund.markCompleted(gatewayRefundId);
      savedRefund = await this.refundRepo.save(lockRefund);
    }

    if (payment && this.paymentRepo) {
      payment.addRefund(refundAmount);
      await this.paymentRepo.save(payment);
    }

    let totalRefunded = refundAmount;
    if (this.refundRepo) {
      const orderRefunds = await this.refundRepo.findByOrderId(order.id);
      totalRefunded = orderRefunds
        .filter((r) => r.status === 'COMPLETED')
        .reduce((sum, r) => sum + r.amount, 0);
    }

    const targetPaymentStatus = totalRefunded >= order.totalAmount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (order.paymentStatus !== targetPaymentStatus && order.paymentStatus !== 'REFUNDED') {
      order.updatePaymentStatus(targetPaymentStatus);
    }

    const allOrderReturns = await this.returnRepo.findByOrderId(order.id);
    const totalReturnedQty = allOrderReturns
      .filter((r) => r.status === 'REFUNDED' || r.id === returnEntity.id)
      .reduce((sum, r) => sum + r.quantity, 0);
    const totalOrderedQty = order.items.reduce((sum: number, i: any) => sum + i.quantity, 0);

    if (totalReturnedQty >= totalOrderedQty) {
      order.updateStatus('RETURNED', 'All items returned and refunded');
    }

    await this.orderRepo.save(order);

    if (typeof this.orderRepo.atomicCompleteRefundReservation === 'function') {
      await this.orderRepo.atomicCompleteRefundReservation(
        order.id,
        refundAmount,
        reservationKey
      );
    }

    returnEntity.markRefunded({
      refundId: savedRefund ? savedRefund.id : `RFD-${returnEntity.id.substring(0, 8)}`,
      refundAmount,
      refundMethod,
      refundTransactionId: gatewayRefundId,
    });

    const saved = await this.returnRepo.save(returnEntity);

    // Issue GST Credit Note (ensuring parent TAX_INVOICE exists first)
    try {
      const existingInvoice = await InvoiceService.getExistingInvoice(
        order.id,
        { isAdmin: true },
        'TAX_INVOICE'
      );
      if (!existingInvoice) {
        await InvoiceService.getOrIssueInvoiceForOrder(order.id, { isAdmin: true });
      }
      const matchedOrderItem = order.items?.find(
        (i: any) =>
          (returnEntity.orderItemId && (i.id === returnEntity.orderItemId || i.variantId === returnEntity.orderItemId)) ||
          i.variantId === returnEntity.orderItemId
      );
      await InvoiceService.issueCreditNoteForOrder(order.id, {
        refundId: savedRefund?.id || `ret_${returnEntity.id}`,
        refundAmountRupees: refundAmount,
        reason: returnEntity.reason || 'Return refund processed',
        ...(matchedOrderItem?.variantId
          ? { returnedItem: { variantId: matchedOrderItem.variantId, quantity: returnEntity.quantity } }
          : {}),
      });
    } catch (creditNoteErr: any) {
      logger.error(
        {
          err: creditNoteErr?.message,
          returnId: returnEntity.id,
          orderId: order.id,
          gatewayRefundId,
        },
        '[CRITICAL FINANCIAL FOLLOW-UP] Return refund completed, but its credit note could not be issued.'
      );
    }

    // 8. Audit Log & Real-time Notification
    try {
      let actorId = actor?.id || 'SYSTEM';
      let actorRole = actor?.role ? actor.role.toUpperCase() : 'ADMIN';
      let actorName: string | null = null;
      let actorEmail: string | null = actor?.email || null;

      if (actorId && actorId !== 'SYSTEM' && actorId.length === 24 && mongoose.connection.readyState === 1) {
        try {
          const u = await UserModel.findById(actorId).select('fullName email roleId').lean();
          if (u) {
            actorName = u.fullName;
            actorEmail = actorEmail || u.email;
            if ((u as any).role) actorRole = (u as any).role.toUpperCase();
          }
        } catch {}
      }

      await AuditLogService.getInstance()?.record({
        actorId,
        actorRole,
        actorName,
        actorEmail,
        action: AuditAction.REFUND_COMPLETED,
        resourceType: 'RETURN',
        resourceId: saved.id,
        description: `Refund of ₹${refundAmount} issued for Return #${saved.id.substring(0, 8)} by ${actorName || actorRole} (Ref: ${gatewayRefundId})`,
        after: { refundAmount, refundMethod, refundTransactionId: gatewayRefundId, status: 'REFUNDED' },
      });

      await NotificationService.getInstance().notify({
        userId: saved.userId,
        type: 'RETURN_REQUEST',
        title: '🎉 Refund Successfully Processed',
        message: `Your refund of ₹${refundAmount} for Order #${order.orderNumber || saved.orderId} has been processed via ${refundMethod}. Ref: ${gatewayRefundId}.`,
        metadata: {
          returnId: saved.id,
          orderId: saved.orderId,
          orderNumber: order.orderNumber || null,
          refundAmount,
          refundMethod,
          refundTransactionId: gatewayRefundId,
        },
      });
    } catch {}

    return mapToReturnResponseDTO(saved);
  }
}

export class GetAllReturnsUseCase implements IUseCase<any, { data: ReturnResponseDTO[]; total: number }> {
  constructor(private readonly returnRepo: IReturnRepository) {}

  async execute(query: any): Promise<{ data: ReturnResponseDTO[]; total: number }> {
    const res = await this.returnRepo.findAllReturns(query || {});
    return {
      data: res.data.map(r => mapToReturnResponseDTO(r)),
      total: res.total,
    };
  }
}

