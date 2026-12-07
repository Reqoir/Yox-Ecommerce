/**
 * @file product.use-cases.ts
 * @layer Application › Use Cases
 * 
 * Contains all use cases for the Products module.
 */

import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import { IProductRepository } from '../../domain/repositories/product.repository.interface';
import { IProductVariantRepository } from '../../domain/repositories/product-variant.repository.interface';
import { Product } from '../../domain/entities/product.entity';
import { ProductVariant } from '../../domain/entities/product-variant.entity';
import { CreateProductRequestDTO, UpdateProductRequestDTO, ProductResponseDTO, ProductFilterFacetsDTO } from '../dtos/product.dto';
import { NotFoundError } from '@core/domain/errors/not-found.error';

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
    deliveryAndReturns: product.deliveryAndReturns,
    specifications: product.specifications || [],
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
      throw new Error(`Product with slug ${input.slug} already exists`);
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
      deliveryAndReturns: input.deliveryAndReturns,
      specifications: input.specifications || [],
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
        lowStockThreshold: v.lowStockThreshold || 10,
        weight: v.weight ?? null,
        barcode: v.barcode,
        images: v.images || [],
        isDefault: v.isDefault || false,
        isActive: v.isActive !== undefined ? v.isActive : true,
        size: v.size ? v.size.trim().toUpperCase() : null,
      }));
      savedVariants = await this.variantRepo.saveMany(variantEntities);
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
    if (!product) throw new Error('Product not found');

    if (input.data.slug && input.data.slug !== product.slug) {
      const existing = await this.productRepo.findBySlug(input.data.slug);
      if (existing) throw new Error(`Product with slug ${input.data.slug} already exists`);
    }

    const { variants: _variants, ...updateData } = input.data;
    const updatedProps = { ...product.toJSON(), ...updateData, id: product.id, createdAt: product.createdAt, updatedAt: new Date() };
    const updatedProduct = Product.reconstitute(updatedProps);
    const savedProduct = await this.productRepo.save(updatedProduct);

    if (input.data.variants) {
      await this.variantRepo.deleteByProductId(savedProduct.id);
      
      const variantEntities = input.data.variants.map(v => ProductVariant.create({
        productId: savedProduct.id,
        sku: v.sku,
        title: v.title,
        color: v.color,
        price: v.price,
        comparePrice: v.comparePrice,
        costPrice: v.costPrice,
        stock: v.stock,
        lowStockThreshold: v.lowStockThreshold || 10,
        weight: v.weight ?? null,
        barcode: v.barcode,
        images: v.images || [],
        isDefault: v.isDefault || false,
        isActive: v.isActive !== undefined ? v.isActive : true,
        size: v.size ? v.size.trim().toUpperCase() : null,
      }));
      await this.variantRepo.saveMany(variantEntities);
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
    const deleted = await this.productRepo.delete(id);
    if (!deleted) throw new Error('Product not found');
    await this.variantRepo.deleteByProductId(id);
  }
}

// --- Queries ---

export class GetProductByIdUseCase implements IUseCase<string, ProductResponseDTO> {
  constructor(
    private readonly productRepo: IProductRepository,
    private readonly variantRepo: IProductVariantRepository
  ) {}

  async execute(idOrSlug: string): Promise<ProductResponseDTO> {
    if (!idOrSlug) throw new NotFoundError('Product identifier is required');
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
      throw new NotFoundError(`Product not found with id or slug '${idOrSlug}'`);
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
      ? Math.min(parseInt(query?.limit) || 500, 1000)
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
