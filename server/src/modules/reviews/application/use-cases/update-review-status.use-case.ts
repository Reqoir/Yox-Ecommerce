/**
 * @file update-review-status.use-case.ts
 * @layer Application
 */

import { IReviewRepository } from '../../domain/repositories/review.repository.interface';
import { ReviewStatus } from '../../domain/entities/review.entity';
import { ProductModel } from '../../../products/infrastructure/models/product.model';
import { ApiError } from '@shared/utils/api-error.util';

export class UpdateReviewStatusUseCase {
  constructor(private readonly reviewRepository: IReviewRepository) {}

  async execute(reviewId: string, status: ReviewStatus) {
    const review = await this.reviewRepository.findById(reviewId);
    if (!review) {
      throw ApiError.notFound('Review not found');
    }

    if (review.status === status) {
      return review.toJSON();
    }

    review.updateStatus(status);
    const updatedReview = await this.reviewRepository.update(review);
    
    // Recalculate product rating and review count
    try {
      const { average, count } = await this.reviewRepository.calculateAverageRating(review.productId);
      await ProductModel.findByIdAndUpdate(review.productId, {
        averageRating: average,
        reviewCount: count,
      });
    } catch {
      // Ignore rating calculation errors
    }
    
    return updatedReview.toJSON();
  }
}
