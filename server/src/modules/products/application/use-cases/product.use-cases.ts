/**
 * @file product.use-cases.ts
 * @layer Application › Use Cases
 * 
 * Contains all use cases for the Products module.
 */

import mongoose from 'mongoose';
import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { IProductRepository } from '../../domain/repositories/product.repository.interface';
import { IProductVariantRepository } from '../../domain/repositories/product-variant.repository.interface';
import { Product } from '../../domain/entities/product.entity';
import { ProductVariant } from '../../domain/entities/product-variant.entity';
import { InventoryModel } from '../../../inventory/infrastructure/models/inventory.model';
import { StockLogModel } from '../../../inventory/infrastructure/models/stock-log.model';
import { CreateProductRequestDTO, UpdateProductRequestDTO, ProductResponseDTO, ProductFilterFacetsDTO } from '../dtos/product.dto';
import { ApiError } from '@shared/utils/api-error.util';

async function cleanupInventoryForVariantIds(variantIds: string[]): Promise<void> {
  if (!variantIds.length || mongoose.connection.readyState !== 1) return;
  try {
    const inventories = await InventoryModel.find({ variantId: { $in: variantIds } }).select('_id').lean().exec();
    const inventoryIds = inventories.map((i: any) => i._id?.toString()).filter(Boolean);
    if (inventoryIds.length > 0) {
      await StockLogModel.deleteMany({ inventoryId: { $in: inventoryIds } }).exec();
      await InventoryModel.deleteMany({ _id: { $in: inventoryIds } }).exec();
    }
  } catch {
    // Non-fatal cleanup guard
  }
}

async function syncInventoryForSavedVariants(variants: ProductVariant[]): Promise<void> {
  if (!variants.length || mongoose.connection.readyState !== 1) return;
  try {
    const ops = variants
      .filter((v) => Boolean(v.id))
      .map((v) => ({
        updateOne: {
          filter: { variantId: v.id },
          update: {
            $set: {
              availableStock: typeof v.stock === 'number' ? v.stock : 0,
              lowStockThreshold: typeof v.lowStockThreshold === 'number' ? v.lowStockThreshold : 10,
              updatedAt: new Date(),
            },
            $setOnInsert: {
              reservedStock: 0,
              damagedStock: 0,
              warehouseLocation: null,
            },
          },
          upsert: true,
        },
      }));
    if (ops.length > 0) {
      await InventoryModel.bulkWrite(ops as any);
    }
  } catch {
    // Non-fatal sync guard
  }
}

// --- Mappers ---
function mapToResponseDTO(product: Product, variants: ProductVariant[] = []): ProductResponseDTO {
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    categoryId: product.categoryId,
    subCategoryId: product.subCategoryId,
    brandId: product.brandId,
    shortDescription: product.shortDescription,
    description: product.description,
    sizeAndFit: product.sizeAndFit,
    materialAndCare: product.materialAndCare,
    specifications: product.specifications || [],
    hsnCode: product.hsnCode,
    taxRatePercent: product.taxRatePercent,
    thumbnail: product.thumbnail,
    fit: product.fit,
    tag: product.tag,
    isFeatured: product.isFeatured,
    isActive: product.isActive,
    salesCount: product.salesCount,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
    variants: variants.map(v => v.toJSON()),
  };
}

// --- Commands ---

export class CreateProductUseCase implements IUseCase<CreateProductRequestDTO, ProductResponseDTO> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(input: CreateProductRequestDTO): Promise<ProductResponseDTO> {
    const existing = await this.productRepo.findBySlug(input.slug);
    if (existing) {
      throw ApiError.conflict(`Product with slug ${input.slug} already exists`);
    }

    const product = Product.create({
      name: input.name,
      slug: input.slug,
      categoryId: input.categoryId,
      subCategoryId: input.subCategoryId,
      brandId: input.brandId,
      shortDescription: input.shortDescription,
      description: input.description,
      sizeAndFit: input.sizeAndFit,
      materialAndCare: input.materialAndCare,
      specifications: input.specifications || [],
      hsnCode: input.hsnCode,
      taxRatePercent: input.taxRatePercent,
      thumbnail: input.thumbnail,
      fit: input.fit,
      tag: input.tag,
      isFeatured: input.isFeatured || false,
      isActive: input.isActive !== undefined ? input.isActive : true,
      seoTitle: input.seoTitle,
      seoDescription: input.seoDescription,
    });

    const savedProduct = await this.productRepo.save(product);
    let savedVariants: ProductVariant[] = [];

    if (input.variants && input.variants.length > 0) {
      const variantEntities = input.variants.map(v => ProductVariant.create({
        productId: savedProduct.id,
        sku: v.sku,
        title: v.title,
        color: v.color,
        price: v.price,
        comparePrice: v.comparePrice,
        costPrice: v.costPrice,
        stock: v.stock,
        lowStockThreshold: v.lowStockThreshold ?? 10,
        weight: v.weight ?? null,
        barcode: v.barcode,
        images: v.images || [],
        isDefault: v.isDefault || false,
        isActive: v.isActive !== undefined ? v.isActive : true,
        size: v.size ? v.size.trim().toUpperCase() : null,
      }));
      savedVariants = await this.variantRepo.saveMany(variantEntities);
      await syncInventoryForSavedVariants(savedVariants);
    }

    return mapToResponseDTO(savedProduct, savedVariants);
  }
}

export class UpdateProductUseCase implements IUseCase<{ id: string; data: UpdateProductRequestDTO }, ProductResponseDTO> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(input: { id: string; data: UpdateProductRequestDTO }): Promise<ProductResponseDTO> {
    const product = await this.productRepo.findById(input.id);
    if (!product) throw ApiError.notFound('Product not found');

    if (input.data.slug && input.data.slug !== product.slug) {
      const existing = await this.productRepo.findBySlug(input.data.slug);
      if (existing) throw ApiError.conflict(`Product with slug ${input.data.slug} already exists`);
    }

    const { variants: incomingVariants, ...updateData } = input.data;
    const updatedProps = { ...product.toJSON(), ...updateData, id: product.id, createdAt: product.createdAt, updatedAt: new Date() };
    const updatedProduct = Product.reconstitute(updatedProps);
    const savedProduct = await this.productRepo.save(updatedProduct);

    if (incomingVariants) {
      // Preserve existing variant IDs (match by id first, fallback to SKU) so Inventory, StockLogs, Cart & Order refs stay intact
      const existingVariants = await this.variantRepo.findByProductId(savedProduct.id);
      const existingById = new Map(existingVariants.map((ev) => [ev.id, ev]));
      const existingBySku = new Map(existingVariants.map((ev) => [ev.sku.trim(), ev]));
      const keptExistingIds = new Set<string>();

      const variantEntities = incomingVariants.map((v) => {
        const matched =
          (v.id && existingById.get(v.id)) ||
          existingBySku.get(String(v.sku || '').trim()) ||
          undefined;

        if (matched && matched.id) {
          keptExistingIds.add(matched.id);
          return ProductVariant.reconstitute({
            ...matched.toJSON(),
            sku: v.sku,
            title: v.title,
            color: v.color,
            price: v.price,
            comparePrice: v.comparePrice,
            costPrice: v.costPrice,
            stock: v.stock,
            lowStockThreshold: v.lowStockThreshold ?? matched.lowStockThreshold ?? 10,
            weight: v.weight ?? null,
            barcode: v.barcode,
            images: v.images || [],
            isDefault: v.isDefault || false,
            isActive: v.isActive !== undefined ? v.isActive : true,
            size: v.size ? v.size.trim().toUpperCase() : null,
            id: matched.id,
            productId: savedProduct.id,
            createdAt: matched.createdAt,
            updatedAt: new Date(),
          });
        }

        return ProductVariant.create({
          productId: savedProduct.id,
          sku: v.sku,
          title: v.title,
          color: v.color,
          price: v.price,
          comparePrice: v.comparePrice,
          costPrice: v.costPrice,
          stock: v.stock,
          lowStockThreshold: v.lowStockThreshold ?? 10,
          weight: v.weight ?? null,
          barcode: v.barcode,
          images: v.images || [],
          isDefault: v.isDefault || false,
          isActive: v.isActive !== undefined ? v.isActive : true,
          size: v.size ? v.size.trim().toUpperCase() : null,
        });
      });

      const savedVariants = await this.variantRepo.saveMany(variantEntities);

      const removedVariantIds = existingVariants
        .map((ev) => ev.id)
        .filter((id) => Boolean(id) && !keptExistingIds.has(id));

      for (const removedId of removedVariantIds) {
        await this.variantRepo.delete(removedId);
      }
      await cleanupInventoryForVariantIds(removedVariantIds);
      await syncInventoryForSavedVariants(savedVariants);
    }

    const variants = await this.variantRepo.findByProductId(savedProduct.id);

    return mapToResponseDTO(savedProduct, variants);
  }
}

export class DeleteProductUseCase implements IUseCase<string, void> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(id: string): Promise<void> {
    const existingVariants = await this.variantRepo.findByProductId(id);
    const deleted = await this.productRepo.delete(id);
    if (!deleted) throw ApiError.notFound('Product not found');
    await this.variantRepo.deleteByProductId(id);
    await cleanupInventoryForVariantIds(existingVariants.map((v) => v.id).filter(Boolean));
  }
}

// --- Queries ---

export class GetProductByIdUseCase implements IUseCase<string, ProductResponseDTO> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(idOrSlug: string): Promise<ProductResponseDTO> {
    if (!idOrSlug) throw ApiError.notFound('Product identifier is required');
    const cleanParam = decodeURIComponent(idOrSlug).trim();

    // 1. Try finding by direct ID
    let product = await this.productRepo.findById(cleanParam);

    // 2. Try finding by slug
    if (!product) {
      product = await this.productRepo.findBySlug(cleanParam);
    }

    // 3. Handle suffixed IDs (e.g. "productId-colorName" or "productId__colorName")
    if (!product && (cleanParam.includes('-') || cleanParam.includes('__'))) {
      const separator = cleanParam.includes('__') ? '__' : '-';
      const potentialId = cleanParam.split(separator)[0];
      product = await this.productRepo.findById(potentialId);
      if (!product) {
        product = await this.productRepo.findBySlug(potentialId);
      }
    }

    if (!product) {
      throw ApiError.notFound(`Product not found with id or slug '${idOrSlug}'`);
    }

    // Always use product.id to fetch associated variants
    const variants = await this.variantRepo.findByProductId(product.id);
    return mapToResponseDTO(product, variants);
  }
}

export class GetProductByBarcodeUseCase implements IUseCase<string, ProductResponseDTO | null> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(barcode: string): Promise<ProductResponseDTO | null> {
    const variant = await this.variantRepo.findByBarcode(barcode);
    if (!variant) return null;
    const product = await this.productRepo.findById(variant.productId);
    if (!product) return null;
    const variants = await this.variantRepo.findByProductId(product.id);
    return mapToResponseDTO(product, variants);
  }
}

export class GetAllProductsUseCase implements IUseCase<any, {
  data: ProductResponseDTO[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo?: IProductVariantRepository
  ) {}

  async execute(query: any): Promise<{
    data: ProductResponseDTO[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  }> {
    const isAll = query?.all === 'true' || query?.all === true || query?.limit === 'all';
    const page = Math.max(parseInt(query?.page) || 1, 1);
    const limit = isAll
      ? Math.min(Math.max(parseInt(query?.limit) || 500, 1), 1000)
      : Math.min(Math.max(parseInt(query?.limit) || 100, 1), 1000);

    const result = await this.productRepo.findAll({ ...query, page, limit });
    const productIds = result.data.map(p => p.id);

    // Batch fetch all variants in a single query for high performance
    let allVariants: ProductVariant[] = [];
    if (this.variantRepo && productIds.length > 0) {
      allVariants = await this.variantRepo.findByProductIds(productIds);
    }

    const variantsByProductId = new Map<string, ProductVariant[]>();
    allVariants.forEach((v) => {
      const pId = v.productId;
      if (!variantsByProductId.has(pId)) {
        variantsByProductId.set(pId, []);
      }
      variantsByProductId.get(pId)!.push(v);
    });

    const dataWithVariants = result.data.map((p) => {
      const variants = variantsByProductId.get(p.id) || [];
      return mapToResponseDTO(p, variants);
    });

    const totalPages = Math.ceil(result.total / limit);

    return {
      data: dataWithVariants,
      total: result.total,
      page,
      limit,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    };
  }
}

export class GetProductFilterFacetsUseCase implements IUseCase<any, ProductFilterFacetsDTO> {
  constructor(private readonly productRepo: IProductRepository) {}

  async execute(query: any = {}): Promise<ProductFilterFacetsDTO> {
    return await this.productRepo.getFilterFacets(query);
  }
}

export class GetFeaturedProductsUseCase implements IUseCase<number, ProductResponseDTO[]> {
  constructor(private readonly productRepo: IProductRepository) {}

  async execute(limit: number): Promise<ProductResponseDTO[]> {
    const result = await this.productRepo.findFeatured(limit);
    return result.map(p => mapToResponseDTO(p));
  }
}

export class GetLatestProductsUseCase implements IUseCase<number, ProductResponseDTO[]> {
  constructor(private readonly productRepo: IProductRepository) {}

  async execute(limit: number): Promise<ProductResponseDTO[]> {
    const result = await this.productRepo.findLatest(limit);
    return result.map(p => mapToResponseDTO(p));
  }
}

export class GetBestSellingProductsUseCase implements IUseCase<number, ProductResponseDTO[]> {
  constructor(private readonly productRepo: IProductRepository) {}

  async execute(limit: number): Promise<ProductResponseDTO[]> {
    const result = await this.productRepo.findBestSelling(limit);
    return result.map(p => mapToResponseDTO(p));
  }
}
