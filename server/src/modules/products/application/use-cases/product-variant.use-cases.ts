/**
 * @file product-variant.use-cases.ts
 * @layer Application › Use Cases
 */

import mongoose from 'mongoose';
import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { IProductVariantRepository } from '../../domain/repositories/product-variant.repository.interface';
import { IProductRepository } from '../../domain/repositories/product.repository.interface';
import { ProductVariant } from '../../domain/entities/product-variant.entity';
import { InventoryModel } from '../../../inventory/infrastructure/models/inventory.model';
import { StockLogModel } from '../../../inventory/infrastructure/models/stock-log.model';
import { ApiError } from '@shared/utils/api-error.util';
import { CreateProductVariantRequestDTO, UpdateProductVariantRequestDTO, ProductVariantResponseDTO } from '../dtos/product-variant.dto';

function mapToResponseDTO(variant: ProductVariant): ProductVariantResponseDTO {
  return variant.toJSON();
}

export class CreateProductVariantUseCase implements IUseCase<CreateProductVariantRequestDTO, ProductVariantResponseDTO> {
  constructor(
    private readonly variantRepo: IProductVariantRepository,
    private readonly productRepo: IProductRepository
  ) {}

  async execute(input: CreateProductVariantRequestDTO): Promise<ProductVariantResponseDTO> {
    const product = await this.productRepo.findById(input.productId);
    if (!product) {
      throw ApiError.notFound(`Product with ID ${input.productId} not found`);
    }

    const variant = ProductVariant.create({
      productId: input.productId,
      sku: input.sku,
      title: input.title,
      color: input.color,
      price: input.price,
      comparePrice: input.comparePrice,
      costPrice: input.costPrice,
      stock: input.stock,
      lowStockThreshold: input.lowStockThreshold ?? 10,
      weight: input.weight,
      barcode: input.barcode,
      images: input.images || [],
      isDefault: input.isDefault || false,
      isActive: input.isActive !== undefined ? input.isActive : true,
      size: input.size,
    });

    const savedVariant = await this.variantRepo.save(variant);
    if (mongoose.connection.readyState === 1 && savedVariant.id) {
      await InventoryModel.updateOne(
        { variantId: savedVariant.id },
        {
          $set: {
            availableStock: savedVariant.stock,
            lowStockThreshold: savedVariant.lowStockThreshold,
            updatedAt: new Date(),
          },
          $setOnInsert: { reservedStock: 0, damagedStock: 0, warehouseLocation: null },
        },
        { upsert: true }
      ).exec().catch(() => {});
    }
    return mapToResponseDTO(savedVariant);
  }
}

export class UpdateProductVariantUseCase implements IUseCase<{ id: string; data: UpdateProductVariantRequestDTO }, ProductVariantResponseDTO> {
  constructor(private readonly variantRepo: IProductVariantRepository) {}

  async execute(input: { id: string; data: UpdateProductVariantRequestDTO }): Promise<ProductVariantResponseDTO> {
    const variant = await this.variantRepo.findById(input.id);
    if (!variant) throw ApiError.notFound('ProductVariant not found');

    const updatedProps = { 
      ...variant.toJSON(), 
      ...input.data, 
      id: variant.id, 
      productId: variant.productId, 
      createdAt: variant.createdAt, 
      updatedAt: new Date() 
    };
    
    const updatedVariant = ProductVariant.reconstitute(updatedProps);
    const savedVariant = await this.variantRepo.save(updatedVariant);

    if (mongoose.connection.readyState === 1 && savedVariant.id) {
      const invUpdate: Record<string, any> = { updatedAt: new Date() };
      if (input.data.stock !== undefined) invUpdate.availableStock = savedVariant.stock;
      if (input.data.lowStockThreshold !== undefined) invUpdate.lowStockThreshold = savedVariant.lowStockThreshold;
      await InventoryModel.updateOne({ variantId: savedVariant.id }, { $set: invUpdate }).exec().catch(() => {});
    }

    return mapToResponseDTO(savedVariant);
  }
}

export class DeleteProductVariantUseCase implements IUseCase<string, void> {
  constructor(private readonly variantRepo: IProductVariantRepository) {}

  async execute(id: string): Promise<void> {
    const deleted = await this.variantRepo.delete(id);
    if (!deleted) throw ApiError.notFound('ProductVariant not found');

    if (mongoose.connection.readyState === 1) {
      try {
        const invs = await InventoryModel.find({ variantId: id }).select('_id').lean().exec();
        const invIds = invs.map((i: any) => i._id?.toString()).filter(Boolean);
        if (invIds.length > 0) {
          await StockLogModel.deleteMany({ inventoryId: { $in: invIds } }).exec();
          await InventoryModel.deleteMany({ _id: { $in: invIds } }).exec();
        }
      } catch {
        // Non-fatal cleanup guard
      }
    }
  }
}

export class GetProductVariantByIdUseCase implements IUseCase<string, ProductVariantResponseDTO> {
  constructor(private readonly variantRepo: IProductVariantRepository) {}

  async execute(id: string): Promise<ProductVariantResponseDTO> {
    const variant = await this.variantRepo.findById(id);
    if (!variant) throw ApiError.notFound('ProductVariant not found');
    return mapToResponseDTO(variant);
  }
}

export class GetAllProductVariantsUseCase implements IUseCase<any, { data: ProductVariantResponseDTO[]; total: number }> {
  constructor(private readonly variantRepo: IProductVariantRepository) {}

  async execute(query: any): Promise<{ data: ProductVariantResponseDTO[]; total: number }> {
    const result = await this.variantRepo.findAll(query);
    return {
      data: result.data.map(v => mapToResponseDTO(v)),
      total: result.total,
    };
  }
}
