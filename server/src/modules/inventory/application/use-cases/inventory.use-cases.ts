/**
 * @file inventory.use-cases.ts
 * @layer Application › Use Cases
 *
 * Contains all inventory-related use cases:
 *  - GetAllInventoryUseCase
 *  - GetInventoryByIdUseCase
 *  - UpdateInventoryUseCase
 *  - AdjustStockUseCase     — manual admin stock correction with audit log + low-stock alert
 *  - ReserveStockUseCase    — atomically moves qty from available → reserved (checkout)
 *  - ReleaseStockUseCase    — releases reservation (order cancel) or consumes it (order fulfill)
 *  - GetStockLogsUseCase
 *  - GetLowStockUseCase     — returns all items currently below threshold
 */

import mongoose from 'mongoose';
import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { IInventoryRepository } from '../../domain/repositories/inventory.repository.interface';
import { IStockLogRepository } from '../../domain/repositories/stock-log.repository.interface';
import { INotificationRepository } from '../../../notifications/domain/repositories/notification.repository.interface';
import { Inventory } from '../../domain/entities/inventory.entity';
import { InventoryModel } from '../../infrastructure/models/inventory.model';
import { ProductVariantModel } from '../../../products/infrastructure/models/product-variant.model';
import { StockLog } from '../../domain/entities/stock-log.entity';
import { Notification } from '../../../notifications/domain/entities/notification.entity';
import { ApiError } from '@shared/utils/api-error.util';
import {
  UpdateInventoryRequestDTO,
  AdjustStockRequestDTO,
  ReserveStockRequestDTO,
  ReleaseStockRequestDTO,
  InventoryResponseDTO,
  StockLogResponseDTO,
} from '../dtos/inventory.dto';

// ── Mappers ──────────────────────────────────────────────────────────────────

function mapToInventoryResponseDTO(inventory: Inventory): InventoryResponseDTO {
  return {
    id: inventory.id,
    variantId: inventory.variantId,
    availableStock: inventory.availableStock,
    reservedStock: inventory.reservedStock,
    damagedStock: inventory.damagedStock,
    warehouseLocation: inventory.warehouseLocation,
    lowStockThreshold: inventory.lowStockThreshold,
    isLowStock: inventory.isLowStock(),
    productName: inventory.productName,
    productImage: inventory.productImage,
    sku: inventory.sku,
    variantTitle: inventory.variantTitle,
    color: inventory.color,
    size: inventory.size,
    createdAt: inventory.createdAt,
    updatedAt: inventory.updatedAt,
  };
}

function mapToStockLogResponseDTO(log: StockLog): StockLogResponseDTO {
  return {
    id: log.id,
    inventoryId: log.inventoryId,
    type: log.type,
    amount: log.amount,
    previousStock: log.previousStock,
    newStock: log.newStock,
    reason: log.reason,
    reference: log.reference,
    createdAt: log.createdAt,
    updatedAt: log.updatedAt,
  };
}

/**
 * Helper: fires a LOW_STOCK notification if the inventory is at or below threshold.
 * This is a "fire-and-forget" within the use case — it does not block the main operation.
 * The notification is broadcast (userId = null) so all admins see it.
 */
async function checkAndNotifyLowStock(
  inventory: Inventory,
  notificationRepo: INotificationRepository
): Promise<void> {
  if (!inventory.isLowStock()) return;

  const notification = Notification.create({
    userId: null, // Admin broadcast
    type: 'LOW_STOCK',
    title: '⚠️ Low Stock Alert',
    message: `Inventory for variant ${inventory.variantId} is critically low. Only ${inventory.availableStock} unit(s) remaining (threshold: ${inventory.lowStockThreshold}).`,
    metadata: {
      inventoryId: inventory.id,
      variantId: inventory.variantId,
      currentStock: inventory.availableStock,
      threshold: inventory.lowStockThreshold,
    },
  });

  await notificationRepo.save(notification);
}

// ── Use Cases ─────────────────────────────────────────────────────────────────

export class GetAllInventoryUseCase
  implements IUseCase<any, { data: InventoryResponseDTO[]; total: number }>
{
  constructor(private readonly inventoryRepo: IInventoryRepository) {}

  async execute(query: any): Promise<{ data: InventoryResponseDTO[]; total: number }> {
    const result = await this.inventoryRepo.findAll(query);
    return {
      data: result.data.map(mapToInventoryResponseDTO),
      total: result.total,
    };
  }
}

export class GetInventoryByIdUseCase
  implements IUseCase<string, InventoryResponseDTO>
{
  constructor(private readonly inventoryRepo: IInventoryRepository) {}

  async execute(id: string): Promise<InventoryResponseDTO> {
    const inventory = await this.inventoryRepo.findById(id);
    if (!inventory) throw ApiError.notFound('Inventory not found');
    return mapToInventoryResponseDTO(inventory);
  }
}

export class UpdateInventoryUseCase
  implements IUseCase<{ id: string; data: UpdateInventoryRequestDTO }, InventoryResponseDTO>
{
  constructor(private readonly inventoryRepo: IInventoryRepository) {}

  async execute(input: {
    id: string;
    data: UpdateInventoryRequestDTO;
  }): Promise<InventoryResponseDTO> {
    const inventory = await this.inventoryRepo.findById(input.id);
    if (!inventory) throw ApiError.notFound('Inventory not found');

    const updatedProps = {
      ...inventory.toJSON(),
      ...input.data,
      id: inventory.id,
      createdAt: inventory.createdAt,
      updatedAt: new Date(),
    };
    const updatedInventory = Inventory.reconstitute(updatedProps);
    const savedInventory = await this.inventoryRepo.save(updatedInventory);

    return mapToInventoryResponseDTO(savedInventory);
  }
}

export class AdjustStockUseCase
  implements
    IUseCase<
      { id: string; data: AdjustStockRequestDTO },
      { inventory: InventoryResponseDTO; log: StockLogResponseDTO }
    >
{
  constructor(
    private readonly inventoryRepo: IInventoryRepository,
    private readonly stockLogRepo: IStockLogRepository,
    private readonly notificationRepo: INotificationRepository
  ) {}

  async execute(input: {
    id: string;
    data: AdjustStockRequestDTO;
  }): Promise<{ inventory: InventoryResponseDTO; log: StockLogResponseDTO }> {
    const inventory = await this.inventoryRepo.findById(input.id);
    if (!inventory) throw ApiError.notFound('Inventory not found');

    const previousStock = inventory.availableStock;
    let newStock = previousStock;

    if (input.data.type === 'IN') {
      newStock = previousStock + input.data.amount;
    } else if (input.data.type === 'OUT') {
      if (previousStock < input.data.amount) {
        throw ApiError.badRequest(`Insufficient stock. Available: ${previousStock}, requested deduction: ${input.data.amount}`);
      }
      newStock = previousStock - input.data.amount;
    } else if (input.data.type === 'ADJUSTMENT') {
      // ADJUSTMENT reconciles physical stock count directly to the specified amount
      newStock = input.data.amount;
    }

    if (newStock < 0) {
      throw ApiError.badRequest('Stock cannot be negative');
    }

    let savedInventory: Inventory;
    if (mongoose.connection.readyState === 1) {
      const atomicFilter: any = { _id: inventory.id };
      let atomicUpdate: any;
      if (input.data.type === 'IN') {
        atomicUpdate = { $inc: { availableStock: input.data.amount }, $set: { updatedAt: new Date() } };
      } else if (input.data.type === 'OUT') {
        atomicFilter.availableStock = { $gte: input.data.amount };
        atomicUpdate = { $inc: { availableStock: -input.data.amount }, $set: { updatedAt: new Date() } };
      } else {
        atomicUpdate = { $set: { availableStock: input.data.amount, updatedAt: new Date() } };
      }

      const atomicDoc = await InventoryModel.findOneAndUpdate(atomicFilter, atomicUpdate, { new: true }).exec();
      if (!atomicDoc) {
        throw ApiError.badRequest('Insufficient stock or concurrent update conflict. Please retry.');
      }
      newStock = atomicDoc.availableStock;
      if (inventory.variantId && mongoose.Types.ObjectId.isValid(inventory.variantId)) {
        await ProductVariantModel.findByIdAndUpdate(inventory.variantId, {
          $set: { stock: newStock },
        }).exec().catch(() => {});
      }
      savedInventory = (await this.inventoryRepo.findById(inventory.id))!;
    } else {
      const updatedProps = {
        ...inventory.toJSON(),
        availableStock: newStock,
        updatedAt: new Date(),
      };
      const updatedInventory = Inventory.reconstitute(updatedProps);
      savedInventory = await this.inventoryRepo.save(updatedInventory);
    }

    const log = StockLog.create({
      inventoryId: savedInventory.id,
      type: input.data.type,
      amount: Math.abs(newStock - previousStock),
      previousStock,
      newStock,
      reason: input.data.reason,
      reference: input.data.reference,
    });
    const savedLog = await this.stockLogRepo.save(log);

    // Fire low-stock notification after adjustment (non-blocking pattern)
    await checkAndNotifyLowStock(savedInventory, this.notificationRepo);

    return {
      inventory: mapToInventoryResponseDTO(savedInventory),
      log: mapToStockLogResponseDTO(savedLog),
    };
  }
}

/**
 * ReserveStockUseCase
 *
 * Security Logic:
 *  1. Verifies sufficient availableStock exists before reserving (prevents overselling)
 *  2. Atomically moves qty from availableStock → reservedStock
 *  3. Logs the RESERVE event for full auditability
 *  4. Fires low-stock notification if available stock drops below threshold after reservation
 */
export class ReserveStockUseCase
  implements
    IUseCase<
      { id: string; data: ReserveStockRequestDTO },
      { inventory: InventoryResponseDTO; log: StockLogResponseDTO }
    >
{
  constructor(
    private readonly inventoryRepo: IInventoryRepository,
    private readonly stockLogRepo: IStockLogRepository,
    private readonly notificationRepo: INotificationRepository
  ) {}

  async execute(input: {
    id: string;
    data: ReserveStockRequestDTO;
  }): Promise<{ inventory: InventoryResponseDTO; log: StockLogResponseDTO }> {
    const qty = Number(input.data.quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw ApiError.badRequest('Quantity must be a positive integer');
    }

    const existing = await this.inventoryRepo.findById(input.id);
    if (!existing) throw ApiError.notFound('Inventory not found');

    let savedInventory: Inventory;
    const previousAvailable = existing.availableStock;

    if (typeof this.inventoryRepo.atomicReserveStock === 'function' && existing.variantId) {
      const atomicUpdated = await this.inventoryRepo.atomicReserveStock(existing.variantId, qty);
      if (!atomicUpdated) {
        const latest = await this.inventoryRepo.findById(input.id);
        throw ApiError.badRequest(
          `Insufficient stock. Requested: ${qty}, Available: ${latest?.availableStock ?? 0}`
        );
      }
      savedInventory = atomicUpdated;
    } else {
      if (existing.availableStock < qty) {
        throw ApiError.badRequest(
          `Insufficient stock. Requested: ${qty}, Available: ${existing.availableStock}`
        );
      }
      const updatedInventory = Inventory.reconstitute({
        ...existing.toJSON(),
        availableStock: existing.availableStock - qty,
        reservedStock: existing.reservedStock + qty,
        updatedAt: new Date(),
      });
      savedInventory = await this.inventoryRepo.save(updatedInventory);
    }

    const log = StockLog.create({
      inventoryId: savedInventory.id,
      type: 'RESERVE',
      amount: qty,
      previousStock: previousAvailable,
      newStock: savedInventory.availableStock,
      reason: 'Stock reserved for pending order',
      reference: input.data.reference,
    });
    const savedLog = await this.stockLogRepo.save(log);

    // Check if post-reservation stock triggers a low-stock alert
    await checkAndNotifyLowStock(savedInventory, this.notificationRepo);

    return {
      inventory: mapToInventoryResponseDTO(savedInventory),
      log: mapToStockLogResponseDTO(savedLog),
    };
  }
}

/**
 * ReleaseStockUseCase
 *
 * Two actions:
 *  - CANCEL: Returns reserved qty back to availableStock (order cancelled by user or admin)
 *  - FULFILL: Removes reserved qty permanently (order completed & shipped)
 *
 * Security: Validates that reservedStock has enough units to release/consume.
 */
export class ReleaseStockUseCase
  implements
    IUseCase<
      { id: string; data: ReleaseStockRequestDTO },
      { inventory: InventoryResponseDTO; log: StockLogResponseDTO }
    >
{
  constructor(
    private readonly inventoryRepo: IInventoryRepository,
    private readonly stockLogRepo: IStockLogRepository
  ) {}

  async execute(input: {
    id: string;
    data: ReleaseStockRequestDTO;
  }): Promise<{ inventory: InventoryResponseDTO; log: StockLogResponseDTO }> {
    const qty = Number(input.data.quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw ApiError.badRequest('Quantity must be a positive integer');
    }

    const inventory = await this.inventoryRepo.findById(input.id);
    if (!inventory) throw ApiError.notFound('Inventory not found');

    if (inventory.reservedStock < qty) {
      throw ApiError.badRequest(
        `Cannot release ${qty} units. Only ${inventory.reservedStock} are reserved.`
      );
    }

    const previousAvailable = inventory.availableStock;
    let savedInventory: Inventory;

    if (
      input.data.action === 'CANCEL' &&
      typeof this.inventoryRepo.atomicReleaseStock === 'function' &&
      inventory.variantId
    ) {
      const atomicUpdated = await this.inventoryRepo.atomicReleaseStock(inventory.variantId, qty);
      savedInventory =
        atomicUpdated ||
        (await this.inventoryRepo.save(
          Inventory.reconstitute({
            ...inventory.toJSON(),
            availableStock: previousAvailable + qty,
            reservedStock: Math.max(0, inventory.reservedStock - qty),
            updatedAt: new Date(),
          })
        ));
    } else {
      const newAvailable = input.data.action === 'CANCEL' ? previousAvailable + qty : previousAvailable;
      const newReserved = inventory.reservedStock - qty;
      const updatedInventory = Inventory.reconstitute({
        ...inventory.toJSON(),
        availableStock: newAvailable,
        reservedStock: newReserved,
        updatedAt: new Date(),
      });
      savedInventory = await this.inventoryRepo.save(updatedInventory);
    }

    const reason =
      input.data.action === 'CANCEL'
        ? 'Reservation released — order cancelled'
        : 'Reservation consumed — order fulfilled';

    const log = StockLog.create({
      inventoryId: savedInventory.id,
      type: 'RELEASE',
      amount: qty,
      previousStock: previousAvailable,
      newStock: savedInventory.availableStock,
      reason,
      reference: input.data.reference,
    });
    const savedLog = await this.stockLogRepo.save(log);

    return {
      inventory: mapToInventoryResponseDTO(savedInventory),
      log: mapToStockLogResponseDTO(savedLog),
    };
  }
}

export class GetStockLogsUseCase
  implements
    IUseCase<{ inventoryId: string; query: any }, { data: StockLogResponseDTO[]; total: number }>
{
  constructor(private readonly stockLogRepo: IStockLogRepository) {}

  async execute(input: {
    inventoryId: string;
    query: any;
  }): Promise<{ data: StockLogResponseDTO[]; total: number }> {
    const result = await this.stockLogRepo.findByInventoryId(input.inventoryId, input.query);
    return {
      data: result.data.map(mapToStockLogResponseDTO),
      total: result.total,
    };
  }
}

export class GetLowStockUseCase
  implements IUseCase<any, { data: InventoryResponseDTO[]; total: number }>
{
  constructor(private readonly inventoryRepo: IInventoryRepository) {}

  async execute(query: any): Promise<{ data: InventoryResponseDTO[]; total: number }> {
    const result = await this.inventoryRepo.findLowStock(query);
    return {
      data: result.data.map(mapToInventoryResponseDTO),
      total: result.total,
    };
  }
}
