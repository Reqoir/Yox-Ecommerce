/**
 * @file payment-report.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ApiResponse } from '@shared/utils/api-response.util';
import { validateRequest } from '@shared/utils/validation.helper';
import {
  GetPaymentSummaryUseCase,
  GetPaymentBreakdownUseCase,
  GetPaymentTransactionsUseCase,
} from '../../application/use-cases/payment-report.use-cases';
import { PaymentReportFilterDTO } from '../../application/dtos/payment-report.dto';

const paymentReportQuerySchema = z.object({
  preset: z.enum(['today', 'yesterday', 'last7days', 'last30days', 'currentMonth', 'custom']).optional(),
  dateFrom: z.string().trim().max(64).optional(),
  dateTo: z.string().trim().max(64).optional(),
  method: z.string().trim().max(32).optional(),
  status: z.string().trim().max(32).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export class PaymentReportController {
  constructor(
    private readonly getSummaryUseCase: GetPaymentSummaryUseCase,
    private readonly getBreakdownUseCase: GetPaymentBreakdownUseCase,
    private readonly getTransactionsUseCase: GetPaymentTransactionsUseCase
  ) {}

  private extractFilter(req: Request): PaymentReportFilterDTO {
    return validateRequest(req, paymentReportQuerySchema as any, 'query') as PaymentReportFilterDTO;
  }

  getSummary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filter = this.extractFilter(req);
      const result = await this.getSummaryUseCase.execute(filter);
      ApiResponse.success(res, result, 'Payment summary report calculated successfully');
    } catch (error) {
      next(error);
    }
  };

  getBreakdown = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filter = this.extractFilter(req);
      const result = await this.getBreakdownUseCase.execute(filter);
      ApiResponse.success(res, result, 'Payment breakdown report calculated successfully');
    } catch (error) {
      next(error);
    }
  };

  getTransactions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filter = this.extractFilter(req);
      const result = await this.getTransactionsUseCase.execute(filter);
      ApiResponse.success(res, result, 'Payment transactions report retrieved successfully');
    } catch (error) {
      next(error);
    }
  };

  getFullReport = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const filter = this.extractFilter(req);
      const [summary, breakdown, transactions] = await Promise.all([
        this.getSummaryUseCase.execute(filter),
        this.getBreakdownUseCase.execute(filter),
        this.getTransactionsUseCase.execute(filter),
      ]);
      ApiResponse.success(
        res,
        { summary, breakdown, transactions },
        'Full payment report calculated successfully'
      );
    } catch (error) {
      next(error);
    }
  };
}
