/**
 * @file razorpay.service.ts
 * @layer Infrastructure › Services
 * @description Bank-grade integration with Razorpay Payment Gateway SDK
 */

import Razorpay from 'razorpay';
import crypto from 'crypto';
import { env } from '@core/infrastructure/config/env';

export interface CreateRazorpayOrderInput {
  amountInPaise: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface VerifySignatureInput {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export class RazorpayService {
  private razorpayInstance: Razorpay | null = null;

  constructor() {
    if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) {
      this.razorpayInstance = new Razorpay({
        key_id: env.RAZORPAY_KEY_ID,
        key_secret: env.RAZORPAY_KEY_SECRET,
      });
    }
  }

  private getInstance(): Razorpay {
    if (!this.razorpayInstance) {
      if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
        throw new Error('Razorpay API keys (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are not configured.');
      }
      this.razorpayInstance = new Razorpay({
        key_id: env.RAZORPAY_KEY_ID,
        key_secret: env.RAZORPAY_KEY_SECRET,
      });
    }
    return this.razorpayInstance;
  }

  /**
   * Create an official payment order on Razorpay Gateway
   */
  async createGatewayOrder(input: CreateRazorpayOrderInput): Promise<{
    id: string;
    amount: number;
    currency: string;
    receipt?: string;
    status: string;
  }> {
    const instance = this.getInstance();

    const options = {
      amount: Math.round(input.amountInPaise),
      currency: input.currency || 'INR',
      receipt: input.receipt,
      notes: input.notes || {},
    };

    const order = await instance.orders.create(options);
    return {
      id: order.id,
      amount: Number(order.amount),
      currency: order.currency,
      receipt: order.receipt,
      status: order.status,
    };
  }

  /**
   * Verify HMAC SHA-256 signature using timing-safe comparison to prevent timing attack vulnerabilities.
   * Enforces strict type, length (64-char hex), and format validation before comparison.
   */
  verifyPaymentSignature(input: VerifySignatureInput): boolean {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = input;
    if (
      !razorpayOrderId ||
      !razorpayPaymentId ||
      !razorpaySignature ||
      typeof razorpayOrderId !== 'string' ||
      typeof razorpayPaymentId !== 'string' ||
      typeof razorpaySignature !== 'string'
    ) {
      return false;
    }

    const cleanSignature = razorpaySignature.trim();
    // HMAC-SHA256 digests in hex format are strictly 64 hexadecimal characters
    if (!/^[a-f0-9]{64}$/i.test(cleanSignature)) {
      return false;
    }

    const secret = env.RAZORPAY_KEY_SECRET;
    if (!secret) {
      throw new Error('Razorpay secret is missing on server.');
    }

    const body = `${razorpayOrderId.trim()}|${razorpayPaymentId.trim()}`;
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(body)
      .digest('hex');

    try {
      const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
      const actualBuffer = Buffer.from(cleanSignature, 'utf8');

      if (expectedBuffer.length !== actualBuffer.length) {
        return false;
      }

      return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
    } catch {
      return false;
    }
  }

  /**
   * Verify Razorpay Webhook HMAC SHA-256 signature against raw request body using timing-safe comparison.
   * Enforces strict type, length (64-char hex), and format validation.
   */
  verifyWebhookSignature(rawBody: Buffer | string, signature: string, secret?: string): boolean {
    const webhookSecret = (secret ?? env.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
    if (!webhookSecret || !signature || !rawBody || typeof signature !== 'string') {
      return false;
    }

    const cleanSignature = signature.trim();
    if (!/^[a-f0-9]{64}$/i.test(cleanSignature)) {
      return false;
    }

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');

    try {
      const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
      const actualBuffer = Buffer.from(cleanSignature, 'utf8');
      if (expectedBuffer.length !== actualBuffer.length) {
        return false;
      }
      return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
    } catch {
      return false;
    }
  }

  /**
   * Fetch payment details directly from Razorpay API for secondary validation
   */
  async fetchPayment(paymentId: string): Promise<any> {
    const instance = this.getInstance();
    return await instance.payments.fetch(paymentId);
  }

  /**
   * Issue an official gateway refund on Razorpay with X-Refund-Idempotency and receipt support.
   * Razorpay's /v1/payments/{id}/refund supports the X-Refund-Idempotency header (>=10 chars, [a-zA-Z0-9_-]).
   * Because razorpay-node v2.9.8 strips custom headers in api.js, we use the SDK's authenticated
   * axios transport (instance.api.rq) when available so X-Refund-Idempotency is preserved.
   */
  async createRefund(
    paymentId: string,
    amountInPaise: number,
    notes?: Record<string, string>,
    receipt?: string,
    idempotencyKey?: string
  ): Promise<{
    id: string;
    paymentId: string;
    amount: number;
    status: string;
  }> {
    const instance = this.getInstance();
    const payload: any = {
      amount: Math.round(amountInPaise),
      notes: notes || {},
    };
    if (receipt) {
      payload.receipt = receipt;
    }

    const rq = (instance as any).api?.rq;
    if (rq && typeof rq.post === 'function' && idempotencyKey) {
      try {
        const res = await rq.post(`/v1/payments/${paymentId}/refund`, payload, {
          headers: {
            'X-Refund-Idempotency': idempotencyKey,
          },
        });
        const refund = res?.data;
        return {
          id: refund.id,
          paymentId: refund.payment_id,
          amount: Number(refund.amount),
          status: refund.status || 'processed',
        };
      } catch (axiosErr: any) {
        if (axiosErr?.response) {
          throw {
            statusCode: axiosErr.response.status,
            error: axiosErr.response.data?.error || { description: axiosErr.message },
            message: axiosErr.response.data?.error?.description || axiosErr.message,
          };
        }
        throw axiosErr;
      }
    }

    try {
      const refund = await (instance.payments as any).refund(paymentId, payload);
      return {
        id: refund.id,
        paymentId: refund.payment_id,
        amount: Number(refund.amount),
        status: refund.status || 'processed',
      };
    } catch (err: any) {
      if (err instanceof TypeError && err.message?.includes("reading 'status'")) {
        const netErr: any = new Error('Gateway network timeout or connection drop (no HTTP response received)');
        netErr.code = 'ETIMEDOUT';
        throw netErr;
      }
      throw err;
    }
  }

  /**
   * Fetch all refunds associated with a payment across paginated responses for reconciliation.
   * Uses Razorpay SDK v2.9.8 `payments.fetchMultipleRefund` (GET /v1/payments/:id/refunds).
   * Propagates API errors so reconciliation distinguishes empty results from lookup failures.
   */
  async fetchPaymentRefunds(paymentId: string, maxPages: number = 20): Promise<any[]> {
    const instance = this.getInstance();
    const pageSize = 100;
    const allItems: any[] = [];
    const seenIds = new Set<string>();
    let skip = 0;

    for (let page = 0; page < maxPages; page++) {
      let response: any;
      if (typeof (instance.payments as any).fetchMultipleRefund === 'function') {
        response = await (instance.payments as any).fetchMultipleRefund(paymentId, {
          count: pageSize,
          skip,
        });
      } else if (typeof (instance.refunds as any)?.all === 'function') {
        response = await (instance.refunds as any).all({
          payment_id: paymentId,
          count: pageSize,
          skip,
        });
      } else {
        break;
      }

      const items: any[] = response?.items || (Array.isArray(response) ? response : []);
      for (const item of items) {
        if (item && item.id) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            allItems.push(item);
          }
        } else if (item) {
          allItems.push(item);
        }
      }

      if (items.length < pageSize) {
        return allItems;
      }
      skip += items.length;
    }

    // Reached maxPages with a full page: cannot prove no refund exists beyond this boundary
    throw new Error(
      `RECONCILIATION_PAGINATION_TRUNCATED: Exceeded maxPages (${maxPages}) while fetching refunds for payment ${paymentId}`
    );
  }

  /**
   * Fetch a specific refund by refundId directly from Razorpay
   */
  async fetchRefund(refundId: string): Promise<any> {
    const instance = this.getInstance();
    return await (instance.refunds as any).fetch(refundId);
  }
}

