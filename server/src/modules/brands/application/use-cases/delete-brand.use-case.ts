/**
 * @file delete-brand.use-case.ts
 * @layer Application › Use Cases
 *
 * Use case for deleting a brand.
 */

import mongoose from 'mongoose';
import { ApiError } from '@shared/utils/api-error.util';
import { IBrandRepository } from '../../domain/repositories/brand.repository.interface';
import { ProductModel } from '../../../products/infrastructure/models/product.model';

export class DeleteBrandUseCase {
  constructor(private readonly brandRepository: IBrandRepository) {}

  public async execute(id: string): Promise<void> {
    const existingBrand = await this.brandRepository.findById(id);
    if (!existingBrand) {
      throw ApiError.notFound('Brand not found.');
    }

    if (mongoose.connection.readyState === 1) {
      const linkedProducts = await ProductModel.countDocuments({ brandId: id }).exec();
      if (linkedProducts > 0) {
        throw ApiError.badRequest(
          `Cannot delete brand linked to ${linkedProducts} product(s). Reassign or remove brand from those products first.`
        );
      }
    }

    const deleted = await this.brandRepository.delete(id);
    if (!deleted) {
      throw ApiError.internal('Failed to delete brand.');
    }
  }
}
