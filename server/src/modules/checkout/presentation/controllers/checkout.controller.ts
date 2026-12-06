/**
 * @file checkout.controller.ts
 * @layer Presentation
 * 
 * Express controller for Checkout endpoints.
 */

import { Request, Response, NextFunction } from 'express';
import { HttpStatus } from '../../../../shared/constants/http-status.constants';
import { ApiResponse } from '../../../../shared/utils/api-response.util';
import { GetCheckoutSummaryUseCase } from '../../application/use-cases/get-checkout-summary.use-case';
import { QuoteCheckoutUseCase } from '../../application/use-cases/quote-checkout.use-case';

export class CheckoutController {
  constructor(
    private readonly getCheckoutSummaryUseCase: GetCheckoutSummaryUseCase,
    private readonly quoteCheckoutUseCase?: QuoteCheckoutUseCase
  ) {}

  /**
   * POST /api/v1/checkout/quote
   * Body: { directBuyItem?: { variantId, quantity }, couponId? }
   * Authoritative price breakdown identical to what order placement will charge.
   */
  quote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!this.quoteCheckoutUseCase) {
        throw new Error('Checkout quote is not configured');
      }
      const body = (req.body || {}) as Record<string, any>;
      const direct = body.directBuyItem && typeof body.directBuyItem === 'object' ? body.directBuyItem : null;
      const quote = await this.quoteCheckoutUseCase.execute({
        userId: req.user!.id,
        directBuyItem: direct
          ? { variantId: typeof direct.variantId === 'string' ? direct.variantId : undefined, quantity: direct.quantity }
          : null,
        couponId: typeof body.couponId === 'string' ? body.couponId.slice(0, 100) : null,
      });
      ApiResponse.success(res, quote, 'Checkout quote calculated successfully', HttpStatus.OK);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/v1/checkout/summary
   */
  getSummary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.id;
      const summary = await this.getCheckoutSummaryUseCase.execute(userId);
      ApiResponse.success(res, summary, 'Checkout summary retrieved successfully', HttpStatus.OK);
    } catch (error) {
      next(error);
    }
  };
}
