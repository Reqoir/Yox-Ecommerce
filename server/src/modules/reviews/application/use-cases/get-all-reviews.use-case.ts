/**
 * @file get-all-reviews.use-case.ts
 * @layer Application
 */

import { IReviewRepository } from '../../domain/repositories/review.repository.interface';

export class GetAllReviewsUseCase {
  constructor(private readonly reviewRepository: IReviewRepository) {}

  async execute(page: number, limit: number, status?: string, search?: string) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
    const skip = (safePage - 1) * safeLimit;
    const { reviews, total, counts } = await this.reviewRepository.findAll({
      skip,
      limit: safeLimit,
      status,
      search,
    });
    return {
      reviews: reviews.map((r) => (typeof r.toJSON === 'function' ? r.toJSON() : r)),
      total,
      page: safePage,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      counts: counts || { all: total, pending: 0, approved: total, rejected: 0 },
    };
  }
}
