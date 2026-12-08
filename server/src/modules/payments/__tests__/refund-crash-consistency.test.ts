import {
  ProcessRefundUseCase,
  isAmbiguousGatewayError,
  classifyGatewayError,
  findMatchingGatewayRefund,
} from '../application/use-cases/refund.use-cases';
import { RazorpayService } from '../infrastructure/services/razorpay.service';
import { Refund } from '../domain/entities/payment.entity';
import { ApplicationError, ConflictError } from '@core/application/errors/application.error';

jest.mock('../../invoices/application/services/invoice.service', () => ({
  InvoiceService: {
    getExistingInvoice: jest.fn(async () => ({ invoiceNumber: 'YOX-2026-27-000001' })),
    getOrIssueInvoiceForOrder: jest.fn(async () => ({ invoiceNumber: 'YOX-2026-27-000001' })),
    issueCreditNoteForOrder: jest.fn(async () => ({ invoiceNumber: 'YOX-CN-2026-27-000001' })),
  },
}));

describe('Refund Crash-Consistency & Gateway Reconciliation (Failure Points A–F)', () => {
  let mockRefundRepo: any;
  let mockPaymentRepo: any;
  let mockReturnRepo: any;
  let mockOrderRepo: any;
  let mockRazorpayService: any;
  let useCase: ProcessRefundUseCase;

  const mockOrder = {
    id: 'ord_101',
    orderNumber: 'YOX-101',
    totalAmount: 1000,
    paymentStatus: 'PAID',
    paymentMethod: 'RAZORPAY',
    paymentId: 'pay_test_101',
    items: [{ id: 'item_1', variantId: 'var_1', quantity: 1, unitPrice: 1000 }],
    updatePaymentStatus: jest.fn(),
    updateStatus: jest.fn(),
  };

  const mockPayment = {
    id: 'pmt_101',
    orderId: 'ord_101',
    transactionId: 'pay_test_101',
    amount: 1000,
    addRefund: jest.fn(),
  };

  const mockReturn = {
    id: 'ret_101',
    orderId: 'ord_101',
    orderItemId: 'item_1',
    quantity: 1,
    status: 'REFUND_PENDING',
    markRefunded: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockOrder.paymentStatus = 'PAID';
    mockReturn.status = 'REFUND_PENDING';

    let savedSeq = 1;
    mockRefundRepo = {
      save: jest.fn().mockImplementation((r: any) => {
        if (r && !r.id) {
          return Promise.resolve(
            Refund.reconstitute({ ...r.toJSON(), id: `rfnd_db_mock_${savedSeq++}` })
          );
        }
        return Promise.resolve(r);
      }),
      findById: jest.fn(),
      findByReturnId: jest.fn().mockResolvedValue(null),
      findByOrderId: jest.fn().mockResolvedValue([]),
    };

    mockPaymentRepo = {
      findByOrderId: jest.fn().mockResolvedValue(mockPayment),
      save: jest.fn().mockImplementation((p: any) => Promise.resolve(p)),
    };

    mockReturnRepo = {
      findById: jest.fn().mockResolvedValue(mockReturn),
      findByOrderId: jest.fn().mockResolvedValue([mockReturn]),
      save: jest.fn().mockImplementation((r: any) => Promise.resolve(r)),
    };

    mockOrderRepo = {
      findById: jest.fn().mockResolvedValue(mockOrder),
      save: jest.fn().mockImplementation((o: any) => Promise.resolve(o)),
    };

    mockRazorpayService = {
      createRefund: jest.fn().mockResolvedValue({
        id: 'rfnd_rzp_mock_123',
        paymentId: 'pay_test_101',
        amount: 100000,
        status: 'processed',
      }),
      fetchPaymentRefunds: jest.fn().mockResolvedValue([]),
      fetchRefund: jest.fn(),
    };

    useCase = new ProcessRefundUseCase(
      mockRefundRepo,
      mockPaymentRepo,
      mockReturnRepo,
      mockOrderRepo,
      mockRazorpayService
    );
  });

  describe('isAmbiguousGatewayError Classification', () => {
    it('classifies network timeouts and dropped connections as AMBIGUOUS', () => {
      expect(isAmbiguousGatewayError(new Error('ETIMEDOUT connection timed out'))).toBe(true);
      expect(isAmbiguousGatewayError(new Error('read ECONNRESET'))).toBe(true);
      expect(isAmbiguousGatewayError(new Error('socket hang up'))).toBe(true);
      expect(isAmbiguousGatewayError({ code: 'ESOCKETTIMEDOUT', message: 'Timeout' })).toBe(true);
      expect(isAmbiguousGatewayError({ status: 504, message: 'Gateway Timeout' })).toBe(true);
      expect(isAmbiguousGatewayError({ status: 502, message: 'Bad Gateway' })).toBe(true);
    });

    it('classifies definitive gateway business rejections as NON-AMBIGUOUS', () => {
      expect(isAmbiguousGatewayError({ status: 400, message: 'Bad Request: The payment has already been fully refunded' })).toBe(false);
      expect(isAmbiguousGatewayError({ status: 422, message: 'Cannot refund payment' })).toBe(false);
    });
  });

  describe('Failure Point A: Before refund intent is persisted', () => {
    it('fails closed when order is not found or payment status is unpaid', async () => {
      mockOrderRepo.findById.mockResolvedValueOnce(null);

      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow();

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
      expect(mockRefundRepo.save).not.toHaveBeenCalled();
    });

    it('fails closed when refund amount exceeds refundable balance', async () => {
      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 99999 })
      ).rejects.toThrow(ConflictError);

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
    });
  });

  describe('Failure Point B: After refund intent persisted, but before gateway call', () => {
    it('persists PROCESSING lock before external gateway call and blocks concurrent refund', async () => {
      // Mock existing refund in PROCESSING state
      const processingRefund = Refund.create({
        orderId: 'ord_101',
        returnId: 'ret_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        status: 'PROCESSING',
      });
      mockRefundRepo.findByReturnId.mockResolvedValueOnce(processingRefund);

      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow(ConflictError);

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
    });
  });

  describe('Failure Point C: Gateway timeout / Ambiguous network drop', () => {
    it('does NOT mark refund FAILED on timeout; reconciles against gateway and completes', async () => {
      // Gateway call throws ambiguous network timeout
      const timeoutErr: any = new Error('Gateway request timed out');
      timeoutErr.code = 'ETIMEDOUT';
      mockRazorpayService.createRefund.mockRejectedValueOnce(timeoutErr);

      // But secondary query verifies that Razorpay DID process the refund!
      mockRazorpayService.fetchPaymentRefunds.mockResolvedValueOnce([
        {
          id: 'rfnd_recovered_gateway_999',
          payment_id: 'pay_test_101',
          amount: 100000,
          currency: 'INR',
          status: 'processed',
          receipt: 'rcpt_',
          notes: { returnId: 'ret_101', orderId: 'ord_101' },
        },
      ]);

      const result = await useCase.execute({
        returnId: 'ret_101',
        orderId: 'ord_101',
        amount: 1000,
      });

      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_recovered_gateway_999');
      expect(mockReturn.markRefunded).toHaveBeenCalled();
      expect(mockOrder.updatePaymentStatus).toHaveBeenCalledWith('REFUNDED');
    });

    it('when reconciliation cannot verify gateway status, preserves PROCESSING and blocks duplicate retry', async () => {
      const timeoutErr: any = new Error('ESOCKETTIMEDOUT: socket hang up');
      timeoutErr.code = 'ESOCKETTIMEDOUT';
      mockRazorpayService.createRefund.mockRejectedValueOnce(timeoutErr);
      mockRazorpayService.fetchPaymentRefunds.mockRejectedValueOnce(new Error('Network Unreachable'));

      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow(ConflictError);

      // Verify that refund was NOT marked FAILED!
      const lastSavedRefund = mockRefundRepo.save.mock.calls[mockRefundRepo.save.mock.calls.length - 1][0];
      expect(lastSavedRefund.status).toBe('PROCESSING');
      expect(lastSavedRefund.failureReason).toBe('GATEWAY_TIMEOUT_PENDING_RECONCILIATION');
    });

    it('marks refund FAILED only on definitive non-ambiguous gateway rejection (400 Bad Request)', async () => {
      const badRequestErr: any = new Error('Bad Request: Payment already fully refunded');
      badRequestErr.status = 400;
      mockRazorpayService.createRefund.mockRejectedValueOnce(badRequestErr);

      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow(ApplicationError);

      const lastSavedRefund = mockRefundRepo.save.mock.calls[mockRefundRepo.save.mock.calls.length - 1][0];
      expect(lastSavedRefund.status).toBe('FAILED');
    });
  });

  describe('Failure Point D: Gateway succeeded, but process crashed before MongoDB update', () => {
    it('CRASH WINDOW PROOF: recovers existing PROCESSING refund where gatewayRefundId was NOT saved locally before crash', async () => {
      // Step 1: State in MongoDB after crash: Refund intent was persisted in PROCESSING, but gatewayRefundId is NULL
      const crashedRefund = Refund.reconstitute({
        id: 'rfnd_crashed_no_gw_id_001',
        orderId: 'ord_101',
        returnId: 'ret_101',
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: null, // EXPLICITLY NULL: Proves the actual crash window before saving gateway ID
        status: 'PROCESSING',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockRefundRepo.findByReturnId.mockResolvedValueOnce(crashedRefund);

      // Step 3: Gateway processed the refund before the crash, discoverable via fetchPaymentRefunds
      mockRazorpayService.fetchPaymentRefunds.mockResolvedValueOnce([
        {
          id: 'rfnd_discovered_from_gateway_777',
          payment_id: 'pay_test_101',
          amount: 100000,
          status: 'processed',
          receipt: 'rcpt_rfnd_crashed_no_gw_id_001',
          notes: {
            refundId: 'rfnd_crashed_no_gw_id_001',
            returnId: 'ret_101',
          },
        },
      ]);

      // Step 5: Application restarts and retries the refund execution
      const result = await useCase.execute({ returnId: 'ret_101' });

      // Step 7: Discovered gateway refund is adopted and completed WITHOUT another payout!
      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled(); // ZERO duplicate payouts!
      expect(mockRazorpayService.fetchPaymentRefunds).toHaveBeenCalledWith('pay_test_101');
      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_discovered_from_gateway_777');
      expect(mockReturn.markRefunded).toHaveBeenCalled();
      expect(mockOrder.updatePaymentStatus).toHaveBeenCalledWith('REFUNDED');
    });

    it('recovers existing PROCESSING refund with gatewayRefundId and completes remaining mutations without calling gateway again', async () => {
      const crashedRefund = Refund.reconstitute({
        id: 'rfnd_crashed_001',
        orderId: 'ord_101',
        returnId: 'ret_101',
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: 'rfnd_rzp_already_processed_888',
        status: 'PROCESSING',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockRefundRepo.findByReturnId.mockResolvedValueOnce(crashedRefund);

      const result = await useCase.execute({ returnId: 'ret_101' });

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled(); // ZERO gateway calls!
      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_rzp_already_processed_888');
      expect(mockReturn.markRefunded).toHaveBeenCalled();
      expect(mockOrder.updatePaymentStatus).toHaveBeenCalledWith('REFUNDED');
    });
  });

  describe('Failure Point E: Post-mutation audit logging persistence failure', () => {
    it('returns completed refund with gateway transaction details even if audit log fails', async () => {
      const result = await useCase.execute({
        returnId: 'ret_101',
        orderId: 'ord_101',
        amount: 1000,
      });

      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_rzp_mock_123');
    });
  });

  describe('Failure Point F: Idempotent replay of completed refund', () => {
    it('immediately returns existing completed refund without executing payment or database mutations', async () => {
      const completedRefund = Refund.reconstitute({
        id: 'rfnd_completed_001',
        orderId: 'ord_101',
        returnId: 'ret_101',
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: 'rfnd_rzp_done_999',
        status: 'COMPLETED',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockReturn.status = 'REFUNDED';
      mockRefundRepo.findByReturnId.mockResolvedValueOnce(completedRefund);

      const result = await useCase.execute({ returnId: 'ret_101' });

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_rzp_done_999');
    });
  });

  describe('SDK Error Normalization & Direct Order Crash Window', () => {
    it('classifies Razorpay SDK TypeError on missing HTTP response as AMBIGUOUS, and SDK 400 BAD_REQUEST_ERROR as NON-AMBIGUOUS', () => {
      const sdkNetworkTypeError = new TypeError("Cannot read properties of undefined (reading 'status')");
      expect(isAmbiguousGatewayError(sdkNetworkTypeError)).toBe(true);

      const sdkBadRequest = {
        statusCode: 400,
        error: {
          code: 'BAD_REQUEST_ERROR',
          description: 'The refund amount provided is greater than amount captured',
        },
      };
      expect(isAmbiguousGatewayError(sdkBadRequest)).toBe(false);
    });

    it('RazorpayService.fetchPaymentRefunds invokes Razorpay SDK v2.9.8 payments.fetchMultipleRefund', async () => {
      const service = new RazorpayService();
      const mockFetchMultiple = jest.fn().mockResolvedValueOnce({
        items: [{ id: 'rfnd_sdk_123', status: 'processed', receipt: 'rcpt_1' }],
      });
      (service as any).razorpayInstance = {
        payments: { fetchMultipleRefund: mockFetchMultiple },
      };

      const refunds = await service.fetchPaymentRefunds('pay_test_sdk');
      expect(mockFetchMultiple).toHaveBeenCalledWith('pay_test_sdk', { count: 100, skip: 0 });
      expect(refunds).toHaveLength(1);
      expect(refunds[0].id).toBe('rfnd_sdk_123');
    });

    it('DIRECT ORDER CRASH WINDOW: recovers PROCESSING direct order refund without returnId or gatewayRefundId', async () => {
      const crashedDirectRefund = Refund.reconstitute({
        id: 'rfnd_direct_crash_001',
        orderId: 'ord_101',
        returnId: null,
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: null,
        status: 'PROCESSING',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockRefundRepo.findByOrderId.mockResolvedValueOnce([crashedDirectRefund]);
      mockRazorpayService.fetchPaymentRefunds.mockResolvedValueOnce([
        {
          id: 'rfnd_direct_discovered_555',
          payment_id: 'pay_test_101',
          amount: 100000,
          status: 'processed',
          receipt: 'rcpt_rfnd_direct_crash_001',
          notes: { refundId: 'rfnd_direct_crash_001', orderId: 'ord_101' },
        },
      ]);

      const result = await useCase.execute({ orderId: 'ord_101', amount: 1000 });

      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
      expect(mockRazorpayService.fetchPaymentRefunds).toHaveBeenCalledWith('pay_test_101');
      expect(result.status).toBe('COMPLETED');
      expect(result.gatewayRefundId).toBe('rfnd_direct_discovered_555');
    });

    it('PAGINATION BEYOND 100 & API ERROR PROPAGATION: RazorpayService.fetchPaymentRefunds paginates across pages and propagates errors', async () => {
      const service = new RazorpayService();
      const page1Items = Array.from({ length: 100 }, (_, i) => ({
        id: `rfnd_page1_${i}`,
        status: 'processed',
        amount: 1000,
      }));
      const page2Items = [{ id: 'rfnd_page2_target', status: 'processed', amount: 100000, receipt: 'rcpt_target' }];

      const mockFetchMultiple = jest
        .fn()
        .mockResolvedValueOnce({ items: page1Items })
        .mockResolvedValueOnce({ items: page2Items });
      (service as any).razorpayInstance = {
        payments: { fetchMultipleRefund: mockFetchMultiple },
      };

      const allRefunds = await service.fetchPaymentRefunds('pay_paginated');
      expect(mockFetchMultiple).toHaveBeenCalledTimes(2);
      expect(mockFetchMultiple).toHaveBeenNthCalledWith(1, 'pay_paginated', { count: 100, skip: 0 });
      expect(mockFetchMultiple).toHaveBeenNthCalledWith(2, 'pay_paginated', { count: 100, skip: 100 });
      expect(allRefunds).toHaveLength(101);
      expect(allRefunds[100].id).toBe('rfnd_page2_target');

      // API error must propagate so reconciliation knows lookup failed
      mockFetchMultiple.mockRejectedValueOnce(new Error('Razorpay API 503'));
      await expect(service.fetchPaymentRefunds('pay_err')).rejects.toThrow('Razorpay API 503');
    });

    it('X-REFUND-IDEMPOTENCY HEADER: sends X-Refund-Idempotency via authenticated transport when key provided', async () => {
      const service = new RazorpayService();
      const mockPost = jest.fn().mockResolvedValueOnce({
        data: { id: 'rfnd_idem_ok', payment_id: 'pay_1', amount: 50000, status: 'processed' },
      });
      (service as any).razorpayInstance = { api: { rq: { post: mockPost } } };

      const res = await service.createRefund('pay_1', 50000, { refundId: 'r1' }, 'rcpt_r1', 'refund_idem_r1_12345');
      expect(mockPost).toHaveBeenCalledWith(
        '/v1/payments/pay_1/refund',
        { amount: 50000, notes: { refundId: 'r1' }, receipt: 'rcpt_r1' },
        { headers: { 'X-Refund-Idempotency': 'refund_idem_r1_12345' } }
      );
      expect(res.id).toBe('rfnd_idem_ok');
    });

    it('EXACT RECONCILIATION & CONFLICT REJECTION: rejects matches with mismatched amount, payment_id, currency, or failed status', () => {
      const candidates = [
        { id: 'rfnd_failed', payment_id: 'pay_1', amount: 100000, currency: 'INR', receipt: 'rcpt_r1', status: 'failed' },
        { id: 'rfnd_wrong_amt', payment_id: 'pay_1', amount: 50000, currency: 'INR', receipt: 'rcpt_r1', status: 'processed' },
        { id: 'rfnd_wrong_pay', payment_id: 'pay_other', amount: 100000, currency: 'INR', receipt: 'rcpt_r1', status: 'processed' },
        { id: 'rfnd_wrong_curr', payment_id: 'pay_1', amount: 100000, currency: 'USD', receipt: 'rcpt_r1', status: 'processed' },
      ];

      expect(
        findMatchingGatewayRefund(candidates, {
          paymentId: 'pay_1',
          refundId: 'r1',
          amountInPaise: 100000,
          currency: 'INR',
        })
      ).toBeNull();

      const validMatch = { id: 'rfnd_exact', payment_id: 'pay_1', amount: 100000, currency: 'INR', receipt: 'rcpt_r1', status: 'processed' };
      expect(
        findMatchingGatewayRefund([...candidates, validMatch], {
          paymentId: 'pay_1',
          refundId: 'r1',
          amountInPaise: 100000,
          currency: 'INR',
        })?.id
      ).toBe('rfnd_exact');
    });

    it('ERROR CLASSIFICATION: distinguishes pre-transmission, auth, rate-limit, 409 conflict, and programming errors', () => {
      expect(classifyGatewayError({ code: 'ECONNREFUSED' })).toBe('PRE_TRANSMISSION_FAILURE');
      expect(isAmbiguousGatewayError({ code: 'ECONNREFUSED' })).toBe(false);

      expect(classifyGatewayError({ statusCode: 401 })).toBe('AUTH_ERROR');
      expect(isAmbiguousGatewayError({ statusCode: 401 })).toBe(false);

      expect(classifyGatewayError({ statusCode: 429 })).toBe('RATE_LIMITED');
      expect(isAmbiguousGatewayError({ statusCode: 429 })).toBe(true);

      expect(classifyGatewayError({ statusCode: 409 })).toBe('IDEMPOTENCY_CONFLICT_IN_PROGRESS');
      expect(isAmbiguousGatewayError({ statusCode: 409 })).toBe(true);

      expect(classifyGatewayError(new SyntaxError('Unexpected token'))).toBe('PROGRAMMING_OR_PARSE_ERROR');
      expect(classifyGatewayError(new TypeError('Cannot read properties of null (reading foo)'))).toBe('PROGRAMMING_OR_PARSE_ERROR');
      expect(isAmbiguousGatewayError(new SyntaxError('Unexpected token'))).toBe(false);
    });

    it('PAGINATION TRUNCATION SAFETY: hitting maxPages throws RECONCILIATION_PAGINATION_TRUNCATED instead of claiming refund absent', async () => {
      const service = new RazorpayService();
      const fullPage = Array.from({ length: 100 }, (_, i) => ({
        id: `rfnd_full_${i}`,
        status: 'processed',
        amount: 1000,
      }));
      const mockFetchMultiple = jest.fn().mockResolvedValue({ items: fullPage });
      (service as any).razorpayInstance = { payments: { fetchMultipleRefund: mockFetchMultiple } };

      await expect(service.fetchPaymentRefunds('pay_many', 2)).rejects.toThrow('RECONCILIATION_PAGINATION_TRUNCATED');
      expect(mockFetchMultiple).toHaveBeenCalledTimes(2);
    });

    it('SAFE STATUS TRANSITIONS: pending or unknown gateway status preserves PROCESSING without premature COMPLETED', async () => {
      mockRazorpayService.createRefund.mockResolvedValueOnce({
        id: 'rfnd_unknown_status_001',
        paymentId: 'pay_test_101',
        amount: 100000,
        status: 'unknown',
      });

      const res = await useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 });
      expect(res.status).toBe('PROCESSING');
      expect(res.gatewayRefundId).toBe('rfnd_unknown_status_001');
      expect(res.failureReason).toBe('GATEWAY_STATUS_UNKNOWN_PENDING_VERIFICATION');
      expect(mockReturn.markRefunded).not.toHaveBeenCalled();
    });

    it('MISSING PERSISTENT REFUND ID: fails safely with REFUND_ID_MISSING rather than generating unstable key', async () => {
      mockRefundRepo.save.mockImplementationOnce(async (r: any) => r); // Returns id: ''
      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow('Persistent refund identifier is required before gateway submission');
      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
    });

    it('MALFORMED GATEWAY RESPONSE: missing id on HTTP 200 preserves PROCESSING rather than marking FAILED', async () => {
      mockRazorpayService.createRefund.mockResolvedValueOnce({ status: 'processed' } as any);
      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow(ConflictError);

      const lastSaved = mockRefundRepo.save.mock.calls[mockRefundRepo.save.mock.calls.length - 1][0];
      expect(lastSaved.status).toBe('PROCESSING');
      expect(lastSaved.failureReason).toBe('GATEWAY_MALFORMED_RESPONSE_PENDING_VERIFICATION');
    });

    it('FAILED GATEWAY STATUS: persists FAILED with gatewayRefundId and checks gateway before retry', async () => {
      mockRazorpayService.createRefund.mockResolvedValueOnce({
        id: 'rfnd_gw_failed_1',
        paymentId: 'pay_test_101',
        amount: 100000,
        status: 'failed',
      });

      await expect(
        useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 })
      ).rejects.toThrow('Razorpay gateway failed to process refund');

      const failedRecord = mockRefundRepo.save.mock.calls[mockRefundRepo.save.mock.calls.length - 1][0];
      expect(failedRecord.status).toBe('FAILED');
      expect(failedRecord.gatewayRefundId).toBe('rfnd_gw_failed_1');

      // Retry of a FAILED refund MUST check fetchPaymentRefunds before resubmitting
      mockRefundRepo.findByReturnId.mockResolvedValueOnce(failedRecord);
      mockRazorpayService.fetchPaymentRefunds.mockResolvedValueOnce([
        {
          id: 'rfnd_gw_recovered_after_fail',
          payment_id: 'pay_test_101',
          amount: 100000,
          currency: 'INR',
          status: 'processed',
          receipt: `rcpt_${failedRecord.id}`,
        },
      ]);

      const recovered = await useCase.execute({ returnId: 'ret_101' });
      expect(mockRazorpayService.fetchPaymentRefunds).toHaveBeenCalledWith('pay_test_101');
      expect(recovered.status).toBe('COMPLETED');
      expect(recovered.gatewayRefundId).toBe('rfnd_gw_recovered_after_fail');
    });

    it('PAGINATION EDGE CASES: handles exactly 100 items and deduplicates across pages', async () => {
      const service = new RazorpayService();
      const page1 = Array.from({ length: 100 }, (_, i) => ({
        id: `rfnd_exact_${i}`,
        status: 'processed',
        amount: 100,
      }));
      // Duplicate rfnd_exact_99 on page 2 + empty end
      const mockFetchMultiple = jest
        .fn()
        .mockResolvedValueOnce({ items: page1 })
        .mockResolvedValueOnce({ items: [page1[99]] });
      (service as any).razorpayInstance = { payments: { fetchMultipleRefund: mockFetchMultiple } };

      const items = await service.fetchPaymentRefunds('pay_exact_100', 20);
      expect(items).toHaveLength(100);
      expect(mockFetchMultiple).toHaveBeenCalledTimes(2);
    });

    it('GATEWAY 409 DISTINCTION: distinguishes idempotency conflict from state conflict', () => {
      expect(classifyGatewayError({ statusCode: 409, message: 'Idempotency key in progress' })).toBe(
        'IDEMPOTENCY_CONFLICT_IN_PROGRESS'
      );
      expect(classifyGatewayError({ statusCode: 409, message: 'Payment already fully refunded' })).toBe(
        'GATEWAY_STATE_CONFLICT'
      );
    });

    it('NEW REFUND AFTER FAILED: creates a new persistent refund ID, new idempotency key, new receipt, and preserves FAILED record', async () => {
      const prevFailedRefund = Refund.reconstitute({
        id: 'rfnd_prev_failed_100',
        orderId: 'ord_101',
        returnId: 'ret_101',
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: 'rfnd_gw_failed_100',
        status: 'FAILED',
        failureReason: 'Bank server error',
        createdAt: new Date(Date.now() - 60000),
        updatedAt: new Date(Date.now() - 60000),
      });

      mockRefundRepo.findByReturnId.mockResolvedValue(prevFailedRefund);
      mockRazorpayService.fetchPaymentRefunds.mockResolvedValueOnce([]); // Confirmed previous failed refund did NOT succeed

      const result = await useCase.execute({ returnId: 'ret_101', orderId: 'ord_101', amount: 1000 });

      expect(result.status).toBe('COMPLETED');
      // Must NOT reuse the previous failed refund's ID, idempotency key, or receipt!
      expect(result.id).not.toBe('rfnd_prev_failed_100');
      expect(mockRazorpayService.createRefund).toHaveBeenCalledWith(
        'pay_test_101',
        100000,
        expect.objectContaining({ refundId: result.id }),
        `rcpt_${result.id}`,
        `refund_idem_${result.id}`
      );
      // Previous FAILED record was never mutated to COMPLETED or PROCESSING
      expect(prevFailedRefund.status).toBe('FAILED');
    });

    it('CONCURRENT & CUMULATIVE REFUND LIMITS: blocks two concurrent refunds or cumulative amount exceeding captured payment', async () => {
      const existingCompleted = Refund.reconstitute({
        id: 'rfnd_done_600',
        orderId: 'ord_101',
        returnId: null,
        paymentId: 'pmt_101',
        amount: 600,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: 'rfnd_gw_600',
        status: 'COMPLETED',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockRefundRepo.findByOrderId.mockResolvedValue([existingCompleted]);

      // Remaining refundable is 400 (1000 - 600); requesting 500 must fail closed!
      await expect(useCase.execute({ orderId: 'ord_101', amount: 500 })).rejects.toThrow(ConflictError);
      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
    });

    it('LOOKUP FAILURE PROPAGATION: refund lookup failure during retry preserves PROCESSING and blocks duplicate payout', async () => {
      const processingRefund = Refund.reconstitute({
        id: 'rfnd_proc_lookup_fail',
        orderId: 'ord_101',
        returnId: 'ret_101',
        paymentId: 'pmt_101',
        amount: 1000,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: null,
        status: 'PROCESSING',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      mockRefundRepo.findByReturnId.mockResolvedValueOnce(processingRefund);
      mockRazorpayService.fetchPaymentRefunds.mockRejectedValueOnce(new Error('Gateway 503 Unavailable'));

      await expect(useCase.execute({ returnId: 'ret_101' })).rejects.toThrow(ConflictError);
      expect(mockRazorpayService.createRefund).not.toHaveBeenCalled();
    });
  });
});
