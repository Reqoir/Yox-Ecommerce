/**
 * @file refund.use-cases.ts
 * @layer Application › Use Cases
 */

import crypto from 'crypto';
import { IUseCase } from '@core/application/use-cases/base.use-case.interface';
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
} from '@core/application/errors/application.error';
import { NotFoundError } from '@core/domain/errors/not-found.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { IPaymentRepository, IRefundRepository } from '../../domain/repositories/payment.repository.interface';
import { IReturnRepository } from '../../../returns/domain/repositories/return.repository.interface';
import { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import { Refund } from '../../domain/entities/payment.entity';
import { RazorpayService } from '../../infrastructure/services/razorpay.service';
import { ProcessRefundRequestDTO, RefundResponseDTO } from '../dtos/payment.dto';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';
import { logger } from '@shared/logger/logger';
import { InvoiceService } from '../../../invoices/application/services/invoice.service';
import {
  calculateReturnRefundAmount,
  findOrderItem,
} from '../../../orders/application/services/refund-calculator';

export type GatewayErrorCategory =
  | 'AMBIGUOUS_TIMEOUT_OR_DROP'
  | 'IDEMPOTENCY_CONFLICT_IN_PROGRESS'
  | 'GATEWAY_STATE_CONFLICT'
  | 'PRE_TRANSMISSION_FAILURE'
  | 'DEFINITIVE_REJECTION'
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'PROGRAMMING_OR_PARSE_ERROR'
  | 'UNKNOWN_ERROR';

export function classifyGatewayError(err: any): GatewayErrorCategory {
  if (!err) return 'UNKNOWN_ERROR';

  // Distinguish application programming / JSON parse errors from gateway network drops
  if (err instanceof SyntaxError || err instanceof ReferenceError || err instanceof RangeError) {
    return 'PROGRAMMING_OR_PARSE_ERROR';
  }
  if (err instanceof TypeError) {
    // Only the specific Razorpay SDK v2.9.8 normalizeError crash on missing err.response
    if (String(err.message || '').includes("reading 'status'")) {
      return 'AMBIGUOUS_TIMEOUT_OR_DROP';
    }
    return 'PROGRAMMING_OR_PARSE_ERROR';
  }

  const msg = String(err.message || err.error?.description || '').toLowerCase();
  const code = String(err.code || err.error?.code || '').toUpperCase();
  const status = err.statusCode || err.status;

  if (status === 401 || status === 403 || code === 'AUTHENTICATION_ERROR') {
    return 'AUTH_ERROR';
  }
  if (status === 400 || status === 422 || code === 'BAD_REQUEST_ERROR' || msg.includes('bad request') || msg.includes('cannot refund')) {
    return 'DEFINITIVE_REJECTION';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  if (status === 409) {
    if (
      msg.includes('idempotency') ||
      msg.includes('in progress') ||
      msg.includes('already processing') ||
      msg.includes('concurrent') ||
      msg.length === 0
    ) {
      return 'IDEMPOTENCY_CONFLICT_IN_PROGRESS';
    }
    return 'GATEWAY_STATE_CONFLICT';
  }
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EHOSTUNREACH') {
    return 'PRE_TRANSMISSION_FAILURE';
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKETTIMEDOUT' ||
    code === 'ECONNABORTED' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    (typeof status === 'number' && status >= 500 && status <= 599)
  ) {
    return 'AMBIGUOUS_TIMEOUT_OR_DROP';
  }
  return 'UNKNOWN_ERROR';
}

export function isAmbiguousGatewayError(err: any): boolean {
  const category = classifyGatewayError(err);
  return (
    category === 'AMBIGUOUS_TIMEOUT_OR_DROP' ||
    category === 'IDEMPOTENCY_CONFLICT_IN_PROGRESS' ||
    category === 'RATE_LIMITED'
  );
}

export function findMatchingGatewayRefund(
  allRefunds: any[],
  expected: {
    paymentId: string;
    refundId: string;
    amountInPaise: number;
    currency?: string;
    returnId?: string | null;
    orderId?: string;
  }
): any | null {
  if (!Array.isArray(allRefunds) || allRefunds.length === 0) return null;

  const expectedReceipt = `rcpt_${expected.refundId}`;
  const expectedCurrency = (expected.currency || 'INR').toUpperCase();

  for (const r of allRefunds) {
    if (!r || !r.id) continue;
    const status = String(r.status || '').toLowerCase();
    if (status === 'failed') continue;

    // Correlation match check (receipt or notes)
    const receiptMatch = Boolean(r.receipt && r.receipt === expectedReceipt);
    const notesRefundMatch = Boolean(r.notes?.refundId && r.notes.refundId === expected.refundId);
    const notesReturnMatch = Boolean(expected.returnId && r.notes?.returnId && r.notes.returnId === expected.returnId);
    const notesOrderMatch = Boolean(!expected.returnId && expected.orderId && r.notes?.orderId && r.notes.orderId === expected.orderId);

    const hasCorrelation = receiptMatch || notesRefundMatch || notesReturnMatch || notesOrderMatch;
    if (!hasCorrelation) continue;

    // Validate all available reliable identifiers; reject conflicting matches
    if (r.payment_id && r.payment_id !== expected.paymentId) {
      logger.warn({ refundId: expected.refundId, gatewayRefundId: r.id }, '[RECONCILIATION CONFLICT DETECTED] payment_id mismatch');
      continue;
    }
    if (Math.abs(Number(r.amount) - expected.amountInPaise) !== 0) {
      logger.warn(
        { refundId: expected.refundId, gatewayRefundId: r.id, expectedAmount: expected.amountInPaise, actualAmount: r.amount },
        '[RECONCILIATION CONFLICT DETECTED] amount mismatch'
      );
      continue;
    }
    if (r.currency && String(r.currency).toUpperCase() !== expectedCurrency) {
      logger.warn({ refundId: expected.refundId, gatewayRefundId: r.id, currency: r.currency }, '[RECONCILIATION CONFLICT DETECTED] currency mismatch');
      continue;
    }

    return r;
  }

  return null;
}

export function mapToRefundResponseDTO(refund: Refund): RefundResponseDTO {
  return {
    id: refund.id,
    paymentId: refund.paymentId ?? null,
    orderId: refund.orderId,
    returnId: refund.returnId ?? null,
    amount: refund.amount,
    paymentMethod: refund.paymentMethod,
    gatewayRefundId: refund.gatewayRefundId,
    status: refund.status,
    failureReason: refund.failureReason,
    processedAt: refund.processedAt,
    createdAt: refund.createdAt,
    updatedAt: refund.updatedAt,
  };
}

export interface FlexibleProcessRefundDTO {
  returnId?: string | null;
  orderId?: string;
  amount?: number;
  reason?: string;
  /** Bank transfer UTR / reference for offline (COD / manual) payouts */
  transactionReference?: string;
}

export class ProcessRefundUseCase implements IUseCase<ProcessRefundRequestDTO | FlexibleProcessRefundDTO, RefundResponseDTO> {
  private readonly razorpayService: RazorpayService;

  constructor(
    private readonly refundRepo: IRefundRepository,
    private readonly paymentRepo: IPaymentRepository,
    private readonly returnRepo: IReturnRepository,
    private readonly orderRepo: IOrderRepository,
    razorpayService?: RazorpayService
  ) {
    this.razorpayService = razorpayService ?? new RazorpayService();
  }

  async execute(input: ProcessRefundRequestDTO | FlexibleProcessRefundDTO): Promise<RefundResponseDTO> {
    const returnId = input.returnId || undefined;
    let returnEntity: any = null;
    let orderId = (input as FlexibleProcessRefundDTO).orderId;

    // 1. Optional Return entity resolution & state guards
    if (returnId) {
      returnEntity = await this.returnRepo.findById(returnId);
      if (!returnEntity) throw new NotFoundError('Return record not found');

      if (returnEntity.status === 'REFUNDED') {
        const existing = await this.refundRepo.findByReturnId(returnId);
        if (existing) return mapToRefundResponseDTO(existing);
      }

      if (returnEntity.status !== 'REFUND_PENDING' && returnEntity.status !== 'INSPECTED') {
        throw new ConflictError(`Cannot process refund for return in status: ${returnEntity.status}`);
      }

      const existingRefund = await this.refundRepo.findByReturnId(returnId);
      if (existingRefund) {
        if (existingRefund.status === 'COMPLETED') {
          return mapToRefundResponseDTO(existingRefund);
        }
        if (existingRefund.status === 'PROCESSING') {
          let resolvedGatewayRefundId = existingRefund.gatewayRefundId;

          // Failure Point D / Crash Window: If gatewayRefundId was not saved locally before crash,
          // query Razorpay to discover if the refund was successfully processed by the gateway.
          const recoveryOrder = await this.orderRepo.findById(returnEntity.orderId);
          if (recoveryOrder) {
            const isOnlineMethod = ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(
              String(recoveryOrder.paymentMethod || '').toUpperCase()
            );

            if (!resolvedGatewayRefundId && isOnlineMethod) {
              const recoveryPayment = await this.paymentRepo.findByOrderId(recoveryOrder.id);
              const razorpayPaymentId = recoveryPayment?.transactionId || recoveryOrder.paymentId;
              if (razorpayPaymentId && razorpayPaymentId.startsWith('pay_')) {
                try {
                  const allRefunds = await this.razorpayService.fetchPaymentRefunds(razorpayPaymentId);
                  const matchedRefund = findMatchingGatewayRefund(allRefunds, {
                    paymentId: razorpayPaymentId,
                    refundId: existingRefund.id,
                    amountInPaise: Math.round(existingRefund.amount * 100),
                    currency: 'INR',
                    returnId: returnEntity.id,
                    orderId: recoveryOrder.id,
                  });
                  if (matchedRefund && matchedRefund.id) {
                    resolvedGatewayRefundId = matchedRefund.id;
                    logger.info(
                      { refundId: existingRefund.id, gatewayRefundId: resolvedGatewayRefundId },
                      '[CRASH WINDOW RECONCILED] Discovered existing Razorpay refund processed before crash!'
                    );
                  }
                } catch (reconErr: any) {
                  logger.warn(
                    { err: reconErr?.message, refundId: existingRefund.id },
                    '[CRASH WINDOW RECONCILIATION CHECK FAILED]'
                  );
                }
              }
            }

            if (resolvedGatewayRefundId) {
              const recoveryPayment = await this.paymentRepo.findByOrderId(recoveryOrder.id);
              return await this.completeRefundMutations({
                refund: existingRefund,
                order: recoveryOrder,
                payment: recoveryPayment,
                returnEntity,
                finalRefundAmount: existingRefund.amount,
                gatewayRefundId: resolvedGatewayRefundId,
                isOnlineMethod,
              });
            }
          }
          throw new ConflictError('A refund for this return is already in progress and pending gateway verification. Duplicate refund blocked.');
        }
        if (existingRefund.status === 'FAILED') {
          // Verify previous gateway operation before permitting any resubmission
          const prevOrder = await this.orderRepo.findById(returnEntity.orderId);
          if (prevOrder) {
            const isOnline = ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(
              String(prevOrder.paymentMethod || '').toUpperCase()
            );
            if (isOnline) {
              const prevPayment = await this.paymentRepo.findByOrderId(prevOrder.id);
              const razorpayPaymentId = prevPayment?.transactionId || prevOrder.paymentId;
              if (razorpayPaymentId && razorpayPaymentId.startsWith('pay_')) {
                const allRefunds = await this.razorpayService.fetchPaymentRefunds(razorpayPaymentId);
                const matchedPrev = findMatchingGatewayRefund(allRefunds, {
                  paymentId: razorpayPaymentId,
                  refundId: existingRefund.id,
                  amountInPaise: Math.round(existingRefund.amount * 100),
                  currency: 'INR',
                  returnId: returnEntity.id,
                  orderId: prevOrder.id,
                });
                if (matchedPrev && matchedPrev.id) {
                  existingRefund.markProcessing();
                  await this.refundRepo.save(existingRefund);
                  return await this.completeRefundMutations({
                    refund: existingRefund,
                    order: prevOrder,
                    payment: prevPayment,
                    returnEntity,
                    finalRefundAmount: existingRefund.amount,
                    gatewayRefundId: matchedPrev.id,
                    isOnlineMethod: true,
                  });
                }
              }
            }
          }
        }
      }

      orderId = returnEntity.orderId;
    }

    if (!orderId) {
      throw new ValidationError('orderId or returnId is required to process a refund');
    }

    // 2. Fetch Order & enforce PAID / PARTIALLY_REFUNDED invariant
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError('Associated order not found');

    // REFUND_PROCESSING = paid order that was cancelled and is awaiting its refund
    if (!['PAID', 'PARTIALLY_REFUNDED', 'REFUND_PROCESSING'].includes(order.paymentStatus)) {
      throw new ConflictError(`Cannot refund an order with payment status "${order.paymentStatus}"`);
    }

    // 3. Enforce remaining refundable balance & check for existing PROCESSING crash-window refunds
    const existingOrderRefunds = await this.refundRepo.findByOrderId(order.id);

    // Direct order refund crash-window recovery
    if (!returnId) {
      const existingProcessing = existingOrderRefunds.find(
        (r) => r.status === 'PROCESSING' && !r.returnId
      );
      if (existingProcessing) {
        let resolvedGatewayId = existingProcessing.gatewayRefundId;
        const isOnlineMethod = ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(
          String(order.paymentMethod || '').toUpperCase()
        );
        if (!resolvedGatewayId && isOnlineMethod) {
          const recoveryPayment = await this.paymentRepo.findByOrderId(order.id);
          const razorpayPaymentId = recoveryPayment?.transactionId || order.paymentId;
          if (razorpayPaymentId && razorpayPaymentId.startsWith('pay_')) {
            try {
              const allRefunds = await this.razorpayService.fetchPaymentRefunds(razorpayPaymentId);
              const matchedRefund = findMatchingGatewayRefund(allRefunds, {
                paymentId: razorpayPaymentId,
                refundId: existingProcessing.id,
                amountInPaise: Math.round(existingProcessing.amount * 100),
                currency: 'INR',
                returnId: null,
                orderId: order.id,
              });
              if (matchedRefund && matchedRefund.id) {
                resolvedGatewayId = matchedRefund.id;
                logger.info(
                  { refundId: existingProcessing.id, gatewayRefundId: resolvedGatewayId },
                  '[DIRECT ORDER CRASH WINDOW RECONCILED] Discovered existing Razorpay refund processed before crash!'
                );
              }
            } catch (reconErr: any) {
              logger.warn(
                { err: reconErr?.message, refundId: existingProcessing.id },
                '[DIRECT ORDER RECONCILIATION CHECK FAILED]'
              );
            }
          }
        }

        if (resolvedGatewayId) {
          const recoveryPayment = await this.paymentRepo.findByOrderId(order.id);
          return await this.completeRefundMutations({
            refund: existingProcessing,
            order,
            payment: recoveryPayment,
            returnEntity: null,
            finalRefundAmount: existingProcessing.amount,
            gatewayRefundId: resolvedGatewayId,
            isOnlineMethod,
          });
        }
      }
    }

    const committedAmount = existingOrderRefunds
      .filter((r) => r.status === 'COMPLETED' || r.status === 'PROCESSING')
      .reduce((sum, r) => sum + r.amount, 0);

    const remainingRefundable = Number(Math.max(0, order.totalAmount - committedAmount).toFixed(2));
    if (remainingRefundable <= 0) {
      throw new ConflictError('No refundable balance remaining for this order');
    }

    let requestedAmount = (input as FlexibleProcessRefundDTO).amount;
    if (returnEntity && (requestedAmount === undefined || requestedAmount === null)) {
      const item = findOrderItem(order.items, returnEntity.orderItemId);
      if (!item) throw new NotFoundError('Item snapshot not found in historical order items');

      const orderReturns = typeof this.returnRepo.findByOrderId === 'function'
        ? await this.returnRepo.findByOrderId(order.id)
        : [];
      const otherRefundedQty = orderReturns
        .filter((r: any) => r.id !== returnEntity.id && r.status === 'REFUNDED')
        .reduce((sum: number, r: any) => sum + (r.quantity || 0), 0);

      requestedAmount = calculateReturnRefundAmount({
        order,
        item,
        quantity: returnEntity.quantity,
        remainingRefundable,
        otherRefundedQty,
      });
    } else if (!returnEntity && (requestedAmount === undefined || requestedAmount === null)) {
      // Order-level refund (e.g. a paid order that was cancelled): refund whatever is still owed
      requestedAmount = remainingRefundable;
    }

    if (typeof requestedAmount !== 'number' || !Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      throw new ValidationError('Refund amount must be a positive number');
    }

    if (requestedAmount > remainingRefundable) {
      throw new ConflictError(
        `Requested refund ₹${requestedAmount} exceeds remaining refundable balance ₹${remainingRefundable}`
      );
    }

    const finalRefundAmount = Number(requestedAmount.toFixed(2));

    // 4. Payment lookup
    const payment = await this.paymentRepo.findByOrderId(order.id);
    const existingReturnRefund = returnId ? await this.refundRepo.findByReturnId(returnId) : null;

    // 5. Atomic Order-level Reservation + Persist PROCESSING lock record BEFORE calling external payment gateway
    // Operation A (retry after timeout/pending): reuse existing active/pending record & same idempotency key.
    // Operation B (new refund after previous FAILED record): preserve the FAILED record in history and create a NEW Refund with a new idempotency key.
    const reservationKey = returnEntity
      ? `return:${returnEntity.id}`
      : `direct:${order.id}:${finalRefundAmount}`;
    const fencingToken = crypto.randomUUID();
    let reservedOnOrder = false;
    const isNewReservation = !existingReturnRefund || existingReturnRefund.status === 'FAILED';
    if (isNewReservation && typeof this.orderRepo.atomicReserveRefundAmount === 'function') {
      const reservedOk = await this.orderRepo.atomicReserveRefundAmount(order.id, finalRefundAmount, {
        reservationKey,
        returnId: returnEntity ? returnEntity.id : null,
        fencingToken,
      });
      if (!reservedOk) {
        throw new ConflictError(
          `Concurrent refund ₹${finalRefundAmount} exceeds remaining refundable balance for order ₹${order.totalAmount}`
        );
      }
      reservedOnOrder = true;
    }

    let refund: Refund;
    try {
      if (existingReturnRefund && existingReturnRefund.status !== 'FAILED') {
        existingReturnRefund.markProcessing();
        refund = await this.refundRepo.save(existingReturnRefund);
      } else {
        refund = Refund.create({
          paymentId: payment ? payment.id : null,
          orderId: order.id,
          returnId: returnEntity ? returnEntity.id : null,
          reservationKey,
          fencingToken,
          amount: finalRefundAmount,
          paymentMethod: order.paymentMethod,
          gatewayRefundId: null,
          status: 'PROCESSING',
        });
        refund = await this.refundRepo.save(refund);
      }
    } catch (persistErr) {
      if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
        await this.orderRepo.atomicReleaseRefundReservation(order.id, finalRefundAmount, reservationKey).catch(() => undefined);
      }
      throw persistErr;
    }

    if (isNewReservation && typeof this.orderRepo.atomicConfirmRefundReservation === 'function') {
      const fenced = await this.orderRepo.atomicConfirmRefundReservation(
        order.id,
        reservationKey,
        fencingToken
      );
      if (!fenced) {
        if (refund.id) {
          await this.refundRepo.delete(refund.id).catch(() => undefined);
        }
        throw new ConflictError(
          'Refund reservation lease expired or was reclaimed by orphan recovery before gateway submission. Please retry safely.'
        );
      }
    }

    const gatewayState = { created: false, gatewayRefundId: null as string | null };
    try {
      return await this.executePostLockRefund({
        refund,
        order,
        payment,
        returnEntity,
        finalRefundAmount,
        reason: (input as FlexibleProcessRefundDTO).reason,
        transactionReference: (input as FlexibleProcessRefundDTO).transactionReference,
        gatewayState,
      });
    } catch (err: any) {
      const isAmbiguous = isAmbiguousGatewayError(err) || err?.message?.includes('UNRESOLVED');
      if (!gatewayState.created && refund.status !== 'COMPLETED' && refund.status !== 'FAILED' && !isAmbiguous) {
        if (gatewayState.gatewayRefundId) {
          const failedWithGwId = Refund.reconstitute({
            ...refund.toJSON(),
            gatewayRefundId: gatewayState.gatewayRefundId,
            status: 'FAILED',
            failureReason: err?.message || 'Unexpected error before gateway refund completion',
            updatedAt: new Date(),
          });
          await this.refundRepo.save(failedWithGwId).catch(() => undefined);
        } else {
          refund.markFailed(err?.message || 'Unexpected error before gateway refund completion');
          await this.refundRepo.save(refund).catch(() => undefined);
        }
        if (reservedOnOrder && typeof this.orderRepo.atomicReleaseRefundReservation === 'function') {
          await this.orderRepo.atomicReleaseRefundReservation(order.id, finalRefundAmount, reservationKey).catch(() => undefined);
        }
      } else if (gatewayState.created && gatewayState.gatewayRefundId && refund.status === 'PROCESSING') {
        const preserved = Refund.reconstitute({
          ...refund.toJSON(),
          gatewayRefundId: gatewayState.gatewayRefundId,
          updatedAt: new Date(),
        });
        await this.refundRepo.save(preserved).catch(() => undefined);
      }
      throw err;
    }
  }

  private async executePostLockRefund(ctx: {
    refund: Refund;
    order: any;
    payment: any;
    returnEntity: any;
    finalRefundAmount: number;
    reason?: string;
    transactionReference?: string;
    gatewayState: { created: boolean; gatewayRefundId: string | null };
  }): Promise<RefundResponseDTO> {
    let { refund } = ctx;
    const { order, payment, returnEntity, finalRefundAmount, reason, gatewayState } = ctx;

    // 5b. Two-phase post-lock balance check to block simultaneous over-refund races
    const postLockRefunds = await this.refundRepo.findByOrderId(order.id);
    const activeRefunds = postLockRefunds
      .filter((r) => r.status === 'COMPLETED' || r.status === 'PROCESSING')
      .sort((a, b) => {
        const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (timeDiff !== 0) return timeDiff;
        return String(a.id).localeCompare(String(b.id));
      });

    const hasSelf = activeRefunds.some((r) => r.id && refund.id && r.id === refund.id);
    const orderedActive = hasSelf ? activeRefunds : [...activeRefunds, refund];

    let cumulativeThroughSelf = 0;
    for (const item of orderedActive) {
      cumulativeThroughSelf = Number((cumulativeThroughSelf + item.amount).toFixed(2));
      if ((refund.id && item.id === refund.id) || item === refund) {
        break;
      }
    }

    if (cumulativeThroughSelf > order.totalAmount) {
      throw new ConflictError(
        `Concurrent refund ₹${finalRefundAmount} exceeds remaining refundable balance for order ₹${order.totalAmount}`
      );
    }

    // 6. Execute REAL Razorpay refund for online payments (NEVER invent fake rfnd_ IDs)
    const isOnlineMethod = ['RAZORPAY', 'CARD', 'UPI', 'NET_BANKING', 'WALLET'].includes(
      String(order.paymentMethod || '').toUpperCase()
    );

    let gatewayRefundId: string | null = null;
    let gatewayStatus: string = 'processed';

    if (isOnlineMethod) {
      const razorpayPaymentId = payment?.transactionId || order.paymentId;
      if (!razorpayPaymentId || !razorpayPaymentId.startsWith('pay_')) {
        throw new ValidationError('Cannot execute Razorpay refund without a valid captured payment ID');
      }

      if (!refund.id || typeof refund.id !== 'string' || refund.id.trim().length === 0) {
        throw new ApplicationError(
          'Persistent refund identifier is required before gateway submission',
          'REFUND_ID_MISSING'
        );
      }

      try {
        const stableIdempotencyKey = `refund_idem_${refund.id.trim()}`;
        const rzRefund = await this.razorpayService.createRefund(
          razorpayPaymentId,
          Math.round(finalRefundAmount * 100),
          {
            refundId: refund.id,
            orderId: order.id,
            orderNumber: order.orderNumber,
            returnId: returnEntity?.id || 'DIRECT_REFUND',
            reason: reason || 'Admin refund',
          },
          `rcpt_${refund.id}`,
          stableIdempotencyKey
        );
        if (!rzRefund || typeof rzRefund !== 'object' || typeof rzRefund.id !== 'string' || !rzRefund.id.trim()) {
          // Malformed HTTP 200 response: reconcile via gateway before ever marking FAILED
          const malformedErr: any = new Error('Malformed gateway response: missing refund identifier');
          malformedErr.isMalformedResponse = true;
          throw malformedErr;
        }
        gatewayRefundId = rzRefund.id.trim();
        gatewayStatus = String(rzRefund.status || 'unknown').toLowerCase();
      } catch (rzErr: any) {
        const errCategory = classifyGatewayError(rzErr);
        const shouldReconcile =
          isAmbiguousGatewayError(rzErr) ||
          errCategory === 'GATEWAY_STATE_CONFLICT' ||
          Boolean(rzErr?.isMalformedResponse);

        if (shouldReconcile) {
          logger.warn(
            { err: rzErr?.message, category: errCategory, paymentId: razorpayPaymentId, refundId: refund.id },
            '[AMBIGUOUS / CONFLICT REFUND GATEWAY RESULT] Initiating secondary reconciliation query.'
          );
          try {
            const allRefunds = await this.razorpayService.fetchPaymentRefunds(razorpayPaymentId);
            const matchedRefund = findMatchingGatewayRefund(allRefunds, {
              paymentId: razorpayPaymentId,
              refundId: refund.id,
              amountInPaise: Math.round(finalRefundAmount * 100),
              currency: 'INR',
              returnId: returnEntity?.id || null,
              orderId: order.id,
            });
            if (matchedRefund && matchedRefund.id) {
              gatewayRefundId = matchedRefund.id;
              gatewayStatus = String(matchedRefund.status || 'unknown').toLowerCase();
              gatewayState.created = true;
              gatewayState.gatewayRefundId = gatewayRefundId;
              logger.info(
                { refundId: refund.id, gatewayRefundId },
                '[AMBIGUOUS REFUND RECONCILED] Verified existing Razorpay refund during reconciliation!'
              );
            }
          } catch (reconErr: any) {
            logger.error({ err: reconErr?.message }, '[REFUND RECONCILIATION QUERY FAILED]');
          }
        }

        if (!gatewayRefundId) {
          if (isAmbiguousGatewayError(rzErr) || Boolean(rzErr?.isMalformedResponse)) {
            const unresolved = Refund.reconstitute({
              ...refund.toJSON(),
              failureReason: rzErr?.isMalformedResponse
                ? 'GATEWAY_MALFORMED_RESPONSE_PENDING_VERIFICATION'
                : 'GATEWAY_TIMEOUT_PENDING_RECONCILIATION',
              updatedAt: new Date(),
            });
            await this.refundRepo.save(unresolved).catch(() => undefined);

            throw new ConflictError(
              'Payment gateway response timed out or was malformed. The refund status is UNRESOLVED. A duplicate refund has been blocked to protect against double payouts. The operation remains in PROCESSING state for automated reconciliation.'
            );
          }

          throw new ApplicationError(
            `Razorpay refund failed: ${rzErr?.message || 'Gateway rejected refund request'}`,
            'RAZORPAY_REFUND_FAILED'
          );
        }
      }

      if (!gatewayRefundId || gatewayStatus === 'failed') {
        if (gatewayRefundId) {
          gatewayState.gatewayRefundId = gatewayRefundId;
        }
        throw new ApplicationError(
          'Razorpay gateway failed to process refund',
          'RAZORPAY_REFUND_FAILED'
        );
      }
      gatewayState.created = true;
      gatewayState.gatewayRefundId = gatewayRefundId;
    } else {
      // COD manual/bank payout refund reference (admin-supplied UTR when available)
      const manualRef = String(ctx.transactionReference || '').trim().slice(0, 100);
      gatewayRefundId = manualRef || `cod_rfnd_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
      gatewayStatus = 'processed';
      gatewayState.created = true;
      gatewayState.gatewayRefundId = gatewayRefundId;
    }

    // Handle asynchronous/pending or unknown non-failed gateway refund cleanly without premature completion
    if (gatewayStatus !== 'processed') {
      refund = Refund.reconstitute({
        ...refund.toJSON(),
        gatewayRefundId,
        status: 'PROCESSING',
        failureReason:
          gatewayStatus === 'pending' || gatewayStatus === 'processing'
            ? null
            : `GATEWAY_STATUS_${gatewayStatus.toUpperCase()}_PENDING_VERIFICATION`,
        updatedAt: new Date(),
      });
      refund = await this.refundRepo.save(refund);
      return mapToRefundResponseDTO(refund);
    }

    return await this.completeRefundMutations({
      refund,
      order,
      payment,
      returnEntity,
      finalRefundAmount,
      gatewayRefundId,
      isOnlineMethod,
    });
  }

  private async completeRefundMutations(ctx: {
    refund: Refund;
    order: any;
    payment: any;
    returnEntity: any;
    finalRefundAmount: number;
    gatewayRefundId: string;
    isOnlineMethod: boolean;
  }): Promise<RefundResponseDTO> {
    let { refund } = ctx;
    const { order, payment, returnEntity, finalRefundAmount, gatewayRefundId, isOnlineMethod } = ctx;

    // 7. Mark Refund COMPLETED and update Payment, Return & Order
    refund.markCompleted(gatewayRefundId);
    refund = await this.refundRepo.save(refund);

    if (payment) {
      payment.addRefund(finalRefundAmount);
      await this.paymentRepo.save(payment);
    }

    if (returnEntity) {
      returnEntity.markRefunded({
        refundId: refund.id,
        refundAmount: finalRefundAmount,
        refundTransactionId: gatewayRefundId,
      });
      await this.returnRepo.save(returnEntity);
    }

    const updatedOrderRefunds = await this.refundRepo.findByOrderId(order.id);
    const completedTotal =
      updatedOrderRefunds
        .filter((r) => r.status === 'COMPLETED' && (!refund.id || r.id !== refund.id))
        .reduce((sum, r) => sum + r.amount, 0) + finalRefundAmount;

    const nextPaymentStatus = completedTotal >= order.totalAmount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    if (order.paymentStatus !== nextPaymentStatus && order.paymentStatus !== 'REFUNDED') {
      order.updatePaymentStatus(nextPaymentStatus);
    }

    if (returnEntity) {
      const allReturnsForOrder = await this.returnRepo.findByOrderId(order.id);
      const totalReturnedItems = allReturnsForOrder
        .filter((r) => r.status === 'REFUNDED')
        .reduce((sum, r) => sum + r.quantity, 0);
      const totalOrderedItems = order.items.reduce((sum: number, i: { quantity: number }) => sum + i.quantity, 0);
      if (totalReturnedItems >= totalOrderedItems) {
        order.updateStatus('RETURNED', 'All items returned and refunded');
      }
    }

    await this.orderRepo.save(order);

    const completionReservationKey =
      refund.reservationKey ||
      (returnEntity
        ? `return:${returnEntity.id}`
        : refund.returnId
          ? `return:${refund.returnId}`
          : `direct:${order.id}:${finalRefundAmount}`);
    if (typeof this.orderRepo.atomicCompleteRefundReservation === 'function') {
      await this.orderRepo.atomicCompleteRefundReservation(
        order.id,
        finalRefundAmount,
        completionReservationKey
      );
    }

    let creditNoteNumber: string | null = null;
    try {
      const existingInvoice = await InvoiceService.getExistingInvoice(
        order.id,
        { isAdmin: true },
        'TAX_INVOICE'
      );
      if (!existingInvoice) {
        await InvoiceService.getOrIssueInvoiceForOrder(order.id, { isAdmin: true });
      }

      const returnedItem = returnEntity
        ? findOrderItem(order.items, returnEntity.orderItemId)
        : undefined;
      if (returnEntity && !returnedItem?.variantId) {
        throw new Error('Returned order item could not be matched to the saved order snapshot.');
      }
      const creditNote = await InvoiceService.issueCreditNoteForOrder(order.id, {
        refundId: refund.id,
        refundAmountRupees: finalRefundAmount,
        reason: returnEntity?.reason || 'Refund processed',
        ...(returnEntity && returnedItem?.variantId
          ? { returnedItem: { variantId: returnedItem.variantId, quantity: returnEntity.quantity } }
          : {}),
      });
      creditNoteNumber = creditNote?.invoiceNumber || null;
    } catch (creditNoteError: any) {
      logger.error(
        {
          err: creditNoteError?.message,
          refundId: refund.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          gatewayRefundId,
        },
        '[CRITICAL FINANCIAL FOLLOW-UP] Refund completed, but its credit note could not be issued.'
      );
      try {
        await AuditLogService.getInstance()?.recordCritical({
          actorId: 'ADMIN',
          actorRole: 'ADMIN',
          action: 'REFUND_CREDIT_NOTE_FAILED',
          resourceType: 'Payment',
          resourceId: refund.id,
          description: `Refund ${refund.id} completed, but its credit note could not be issued.`,
          metadata: { orderId: order.id, gatewayRefundId, amount: finalRefundAmount, error: creditNoteError?.message },
        });
      } catch (auditErr: any) {
        logger.error({ err: auditErr?.message, refundId: refund.id }, '[CRITICAL AUDIT RECOVERY] Failed to persist credit note recovery event.');
      }
    }

    // 8. Record critical financial audit log
    // Safe failure handling: If the audit log fails to persist after the gateway and database mutations succeed,
    // we log an emergency recovery alert with all transaction IDs rather than throwing 500,
    // preventing the administrator from re-triggering a duplicate financial refund.
    try {
      await AuditLogService.getInstance()?.recordCritical({
        actorId: 'ADMIN',
        actorEmail: 'admin@yoxfashion.com',
        actorRole: 'ADMIN',
        action: 'REFUND_PROCESSED',
        resourceType: 'Payment',
        resourceId: refund.id,
        description: `Processed refund of ₹${finalRefundAmount} (Gateway Refund ID: ${gatewayRefundId}) for Order #${order.orderNumber}`,
        metadata: {
          gatewayRefundId,
          paymentMethod: order.paymentMethod,
          isOnline: isOnlineMethod,
        },
        after: {
          refundId: refund.id,
          gatewayRefundId,
          amount: finalRefundAmount,
          creditNoteNumber,
          orderId: order.id,
          orderNumber: order.orderNumber,
          paymentStatus: order.paymentStatus,
        },
      });
    } catch (auditErr: any) {
      logger.error(
        {
          err: auditErr?.message,
          refundId: refund.id,
          gatewayRefundId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          amount: finalRefundAmount,
        },
        '[CRITICAL AUDIT RECOVERY] Gateway refund and database order update completed, but audit log persistence failed. DO NOT re-attempt refund.'
      );
    }

    return mapToRefundResponseDTO(refund);
  }
}

export class GetRefundsByOrderUseCase
  implements IUseCase<string | { orderId: string; userId?: string; isAdmin?: boolean }, RefundResponseDTO[]>
{
  constructor(
    private readonly refundRepo: IRefundRepository,
    private readonly orderRepo?: IOrderRepository
  ) {}

  async execute(
    input: string | { orderId: string; userId?: string; isAdmin?: boolean }
  ): Promise<RefundResponseDTO[]> {
    const orderId = typeof input === 'string' ? input : input.orderId;
    const userId = typeof input === 'string' ? undefined : input.userId;
    const isAdmin = typeof input === 'string' ? true : Boolean(input.isAdmin);

    if (!isAdmin) {
      const order = this.orderRepo ? await this.orderRepo.findById(orderId) : null;
      if (!order) {
        throw new NotFoundError('Order not found');
      }
      if (!userId || order.userId !== userId) {
        throw new ForbiddenError('You do not have permission to view refunds for this order');
      }
    }

    const refunds = await this.refundRepo.findByOrderId(orderId);
    return refunds.map(r => mapToRefundResponseDTO(r));
  }
}
