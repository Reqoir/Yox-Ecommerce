/**
 * @file razorpay-signature-security.test.ts
 * @description Verifies Razorpay signature format validation, malformed signature rejection,
 * and timing-safe comparison under adversarial inputs.
 */

import crypto from 'crypto';
import { RazorpayService } from '../infrastructure/services/razorpay.service';
import { env } from '@core/infrastructure/config/env';

describe('Razorpay Signature & Security Deep Verification', () => {
  let razorpayService: RazorpayService;
  const mockSecret = 'test_webhook_secret_key_12345';
  const mockKeySecret = 'test_razorpay_key_secret_67890';

  beforeAll(() => {
    (env as any).RAZORPAY_KEY_ID = 'rzp_test_mock123';
    (env as any).RAZORPAY_KEY_SECRET = mockKeySecret;
    (env as any).RAZORPAY_WEBHOOK_SECRET = mockSecret;
    razorpayService = new RazorpayService();
  });

  describe('Payment Signature Verification', () => {
    it('1. Successfully verifies a genuine HMAC-SHA256 signature', () => {
      const orderId = 'order_DA1234567890';
      const paymentId = 'pay_DA1234567890';
      const body = `${orderId}|${paymentId}`;
      const validSignature = crypto.createHmac('sha256', mockKeySecret).update(body).digest('hex');

      const result = razorpayService.verifyPaymentSignature({
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: validSignature,
      });

      expect(result).toBe(true);
    });

    it('2. Safely rejects non-hex / malformed signatures without unhandled errors', () => {
      const malformedSignatures = [
        'invalid_non_hex_characters_here_1234567890abcdef',
        'too_short',
        'a'.repeat(63), // 63 chars (must be 64)
        'a'.repeat(65), // 65 chars
        'g'.repeat(64), // 'g' is not a valid hex character
        '',
        null as any,
        undefined as any,
        12345 as any,
        { signature: 'fake' } as any,
        ['array_signature'] as any,
      ];

      for (const sig of malformedSignatures) {
        const result = razorpayService.verifyPaymentSignature({
          razorpayOrderId: 'order_123',
          razorpayPaymentId: 'pay_123',
          razorpaySignature: sig,
        });
        expect(result).toBe(false);
      }
    });

    it('3. Safely rejects tampered order ID or payment ID', () => {
      const orderId = 'order_real_123';
      const paymentId = 'pay_real_456';
      const validSignature = crypto
        .createHmac('sha256', mockKeySecret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');

      // Tampered orderId
      expect(
        razorpayService.verifyPaymentSignature({
          razorpayOrderId: 'order_tampered_789',
          razorpayPaymentId: paymentId,
          razorpaySignature: validSignature,
        })
      ).toBe(false);

      // Tampered paymentId
      expect(
        razorpayService.verifyPaymentSignature({
          razorpayOrderId: orderId,
          razorpayPaymentId: 'pay_tampered_789',
          razorpaySignature: validSignature,
        })
      ).toBe(false);
    });
  });

  describe('Webhook Signature Verification', () => {
    it('4. Successfully verifies a genuine raw-body webhook signature', () => {
      const rawPayload = JSON.stringify({ event: 'payment.captured', id: 'evt_12345' });
      const rawBuffer = Buffer.from(rawPayload, 'utf8');
      const validSignature = crypto.createHmac('sha256', mockSecret).update(rawBuffer).digest('hex');

      const result = razorpayService.verifyWebhookSignature(rawBuffer, validSignature);
      expect(result).toBe(true);
    });

    it('5. Safely rejects malformed webhook signatures without throwing exceptions', () => {
      const rawBuffer = Buffer.from('{"event":"payment.captured"}', 'utf8');
      const malformedSignatures = [
        'not_hex_signature',
        '12345',
        'z'.repeat(64),
        '',
        null as any,
        undefined as any,
        true as any,
      ];

      for (const sig of malformedSignatures) {
        const result = razorpayService.verifyWebhookSignature(rawBuffer, sig);
        expect(result).toBe(false);
      }
    });

    it('6. Rejects webhook payload if body was modified after signature generation', () => {
      const originalPayload = '{"event":"payment.captured","amount":5000}';
      const tamperedPayload = '{"event":"payment.captured","amount":100}';
      const validSignature = crypto
        .createHmac('sha256', mockSecret)
        .update(Buffer.from(originalPayload, 'utf8'))
        .digest('hex');

      const result = razorpayService.verifyWebhookSignature(
        Buffer.from(tamperedPayload, 'utf8'),
        validSignature
      );
      expect(result).toBe(false);
    });
  });
});
