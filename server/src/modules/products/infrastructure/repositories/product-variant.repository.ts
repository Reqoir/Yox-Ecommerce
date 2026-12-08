/**
 * @file product-variant.repository.ts
 * @layer Infrastructure › Repositories
 * 
 * Implements the ProductVariantRepository using Mongoose.
 */

import { IProductVariantRepository } from '../../domain/repositories/product-variant.repository.interface';
import { ProductVariant } from '../../domain/entities/product-variant.entity';
import { ProductVariantModel, IProductVariantDocument } from '../models/product-variant.model';
import { Types } from 'mongoose';

export class ProductVariantRepository implements IProductVariantRepository {
  
  private mapToDomain(doc: IProductVariantDocument): ProductVariant {
    const data = doc.toObject();
    return ProductVariant.reconstitute({
      id: data.id,
      productId: data.productId,
      sku: data.sku,
      title: data.title,
      color: data.color,
      price: data.price,
      comparePrice: data.comparePrice,
      costPrice: data.costPrice,
      stock: data.stock,
      lowStockThreshold: data.lowStockThreshold,
      weight: data.weight,
      barcode: data.barcode,
      images: data.images,
      isDefault: data.isDefault,
      isActive: data.isActive,
      size: data.size,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    });
  }

  async save(variant: ProductVariant): Promise<ProductVariant> {
    const data = variant.toJSON();
    const { id, ...rest } = data;
    
    if (id) {
      const updated = await ProductVariantModel.findByIdAndUpdate(id, rest, { new: true }).exec();
      if (!updated) throw new Error('ProductVariant not found');
      return this.mapToDomain(updated);
    } else {
      const created = new ProductVariantModel(rest);
      await created.save();
      return this.mapToDomain(created);
    }
  }

  async saveMany(variants: ProductVariant[]): Promise<ProductVariant[]> {
    const operations = variants.map(variant => {
      const data = variant.toJSON();
      const { id, ...rest } = data;
      if (id) {
        return { updateOne: { filter: { _id: id }, update: { $set: rest }, upsert: true } };
      } else {
        return { insertOne: { document: rest } };
      }
    });
    
    if (operations.length > 0) {
      await ProductVariantModel.bulkWrite(operations as any);
    }
    
    // Simplification: We fetch back by productId assuming they share it for this operation context.
    // In a robust scenario, we'd map bulkWrite results.
    if (variants.length > 0) {
      const productId = variants[0].productId;
      return this.findByProductId(productId);
    }
    return [];
  }

  async findByProductId(productId: string): Promise<ProductVariant[]> {
    const docs = await ProductVariantModel.find({ productId }).exec();
    return docs.map(doc => this.mapToDomain(doc));
  }

  async findByProductIds(productIds: string[]): Promise<ProductVariant[]> {
    if (!productIds || productIds.length === 0) return [];
    const docs = await ProductVariantModel.find({ productId: { $in: productIds } }).exec();
    return docs.map(doc => this.mapToDomain(doc));
  }

  async findById(id: string): Promise<ProductVariant | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await ProductVariantModel.findById(id).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async findByBarcode(barcode: string): Promise<ProductVariant | null> {
    if (!barcode || !barcode.trim()) return null;
    const doc = await ProductVariantModel.findOne({ barcode: barcode.trim() }).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async atomicReserveStock(variantId: string, quantity: number): Promise<ProductVariant | null> {
    if (!Types.ObjectId.isValid(variantId) || !Number.isInteger(quantity) || quantity <= 0) {
      return null;
    }
    const doc = await ProductVariantModel.findOneAndUpdate(
      {
        _id: variantId,
        isActive: true,
        stock: { $gte: quantity },
      },
      {
        $inc: { stock: -quantity },
        $set: { updatedAt: new Date() },
      },
      { new: true }
    ).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async atomicReleaseStock(variantId: string, quantity: number): Promise<ProductVariant | null> {
    if (!Types.ObjectId.isValid(variantId) || !Number.isInteger(quantity) || quantity <= 0) {
      return null;
    }
    const doc = await ProductVariantModel.findOneAndUpdate(
      { _id: variantId },
      {
        $inc: { stock: quantity },
        $set: { updatedAt: new Date() },
      },
      { new: true }
    ).exec();
    return doc ? this.mapToDomain(doc) : null;
  }

  async findAll(query: any = {}): Promise<{ data: ProductVariant[]; total: number }> {
    const filter: any = {};
    if (query.productId) filter.productId = query.productId;
    if (query.isActive !== undefined) filter.isActive = query.isActive;
    
    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), 100);
    const page = Math.max(parseInt(query.page, 10) || 1, 1);
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      ProductVariantModel.find(filter).skip(skip).limit(limit).exec(),
      ProductVariantModel.countDocuments(filter).exec(),
    ]);

    return {
      data: docs.map(doc => this.mapToDomain(doc)),
      total,
    };
  }

  async delete(id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const result = await ProductVariantModel.findByIdAndDelete(id).exec();
    return result !== null;
  }

  async deleteByProductId(productId: string): Promise<boolean> {
    const result = await ProductVariantModel.deleteMany({ productId }).exec();
    return result.acknowledged;
  }
}
