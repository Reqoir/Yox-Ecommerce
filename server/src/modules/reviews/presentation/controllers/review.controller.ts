/**
 * @file review.controller.ts
 * @layer Presentation › Controllers
 */

import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { validateRequest } from '@shared/utils/validation.helper';
import { CreateReviewUseCase } from '../../application/use-cases/create-review.use-case';
import { GetProductReviewsUseCase } from '../../application/use-cases/get-product-reviews.use-case';
import { GetAllReviewsUseCase } from '../../application/use-cases/get-all-reviews.use-case';
import { UpdateReviewStatusUseCase } from '../../application/use-cases/update-review-status.use-case';
import { GetUserReviewsUseCase } from '../../application/use-cases/get-user-reviews.use-case';
import { DeleteReviewUseCase } from '../../application/use-cases/delete-review.use-case';
import { CheckReviewEligibilityUseCase } from '../../application/use-cases/check-review-eligibility.use-case';
import { ReviewStatus } from '../../domain/entities/review.entity';

const createReviewBodySchema = z.object({
  productId: z.string().trim().min(1, 'Product ID is required'),
  rating: z.coerce.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  title: z.string().trim().max(150).optional(),
  comment: z.string().trim().min(1, 'Review comment is required').max(2000),
});

const updateReviewStatusBodySchema = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
});

export class ReviewController {
  constructor(
    private readonly createReviewUseCase: CreateReviewUseCase,
    private readonly getProductReviewsUseCase: GetProductReviewsUseCase,
    private readonly getAllReviewsUseCase?: GetAllReviewsUseCase,
    private readonly updateReviewStatusUseCase?: UpdateReviewStatusUseCase,
    private readonly getUserReviewsUseCase?: GetUserReviewsUseCase,
    private readonly deleteReviewUseCase?: DeleteReviewUseCase,
    private readonly checkReviewEligibilityUseCase?: CheckReviewEligibilityUseCase
  ) {}

  createReview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = (req as any).user?.id;
      if (!userId) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
      }

      const validBody = validateRequest(req, createReviewBodySchema as any, 'body') as any;
      const { productId, rating, title, comment } = validBody;
      const review = await this.createReviewUseCase.execute({
        productId,
        userId,
        rating,
        title,
        comment,
      });

      res.status(201).json({ success: true, data: review });
    } catch (error: any) {
      next(error);
    }
  };

  getProductReviews = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { productId } = req.params;
      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 10));

      const result = await this.getProductReviewsUseCase.execute({ productId, page, limit });
      res.status(200).json({ success: true, data: result });
    } catch (error: any) {
      next(error);
    }
  };

  checkEligibility = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { productId } = req.params;
      const userId = (req as any).user?.id;

      if (!userId) {
        res.status(200).json({
          success: true,
          data: {
            canReview: false,
            hasPurchased: false,
            isDelivered: false,
            alreadyReviewed: false,
            reason: 'LOGIN_REQUIRED',
          },
        });
        return;
      }

      if (!this.checkReviewEligibilityUseCase) {
        res.status(501).json({ message: 'Not implemented' });
        return;
      }

      const result = await this.checkReviewEligibilityUseCase.execute({
        userId,
        productId,
      });

      res.status(200).json({ success: true, data: result });
    } catch (error: any) {
      next(error);
    }
  };

  getAllReviews = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.getAllReviewsUseCase) {
        res.status(501).json({ message: 'Not implemented' });
        return;
      }
      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 10));
      const status = req.query.status as string | undefined;
      const search = req.query.search as string | undefined;

      const result = await this.getAllReviewsUseCase.execute(page, limit, status, search);
      res.status(200).json({ success: true, data: result });
    } catch (error: any) {
      next(error);
    }
  };

  updateReviewStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.updateReviewStatusUseCase) {
        res.status(501).json({ message: 'Not implemented' });
        return;
      }
      const { id } = req.params;
      const validBody = validateRequest(req, updateReviewStatusBodySchema as any, 'body') as { status: ReviewStatus };

      const result = await this.updateReviewStatusUseCase.execute(id, validBody.status);
      res.status(200).json({ success: true, data: result });
    } catch (error: any) {
      next(error);
    }
  };

  deleteReview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.deleteReviewUseCase) {
        res.status(501).json({ message: 'Not implemented' });
        return;
      }
      const { id } = req.params;
      await this.deleteReviewUseCase.execute(id);
      res.status(200).json({ success: true, message: 'Review deleted successfully' });
    } catch (error: any) {
      next(error);
    }
  };

  getUserReviews = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.getUserReviewsUseCase) {
        res.status(501).json({ message: 'Not implemented' });
        return;
      }
      const userId = (req as any).user?.id;
      if (!userId) {
        res.status(401).json({ success: false, message: 'Unauthorized' });
        return;
      }

      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 10));

      const result = await this.getUserReviewsUseCase.execute(userId, page, limit);
      res.status(200).json({ success: true, data: result });
    } catch (error: any) {
      next(error);
    }
  };
}
