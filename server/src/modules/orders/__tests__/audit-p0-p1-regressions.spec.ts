/**
 * @file audit-p0-p1-regressions.spec.ts
 * @description Regression tests for all P0 and P1 audit fixes:
 *  - P0: Real MongoDB OrderRepository persistence round-trip preserving hsnCode & taxRatePercent,
 *        mixed-rate tax-exclusive invoice reconciliation, and line-level refund calculation.
 *  - P1: atomicReserveRefundAmount allowing REFUND_PROCESSING, direct & return Credit Note issuance,
 *        Razorpay refund.processed webhook idempotency + reservation completion, ambiguous gateway timeout safety.
 *  - P1: Shiprocket createAdhocOrder forwarding item hsnCode (never hardcoded 6203).
 *  - P1: Single-use 5-min selectionToken jti, MSG91 SHA-256 replay protection, /auth/refresh authLimiter.
 *  - P1: Zod query validation blocking NoSQL operator injection on admin list endpoints.
 */

import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import express from 'express';
import http from 'node:http';

import { OrderRepository } from '../infrastructure/repositories/order.repository';
import { Order } from '../domain/entities/order.entity';
import { calculateReturnRefundAmount } from '../application/services/refund-calculator';
import { InvoiceService } from '../../invoices/application/services/invoice.service';
import { SettingsModel } from '../../settings/infrastructure/models/settings.model';
import { UserModel } from '../../users/infrastructure/models/user.model';
import { ProcessRefundUseCase } from '../../payments/application/use-cases/refund.use-cases';
import { HandleRazorpayWebhookUseCase } from '../../payments/application/use-cases/razorpay-webhook.use-case';
import { ProcessRefundDirectUseCase } from '../../returns/application/use-cases/return.use-cases';
import { Refund } from '../../payments/domain/entities/payment.entity';
import { Return } from '../../returns/domain/entities/return.entity';
import { ShiprocketService } from '../../shipments/infrastructure/services/shiprocket.service';
import { WarehouseService } from '../../settings/application/services/warehouse.service';
import { LoginPhoneUseCase } from '../../auth/application/use-cases/login-phone.use-case';
import { LoginPhoneSelectUseCase } from '../../auth/application/use-cases/login-phone-select.use-case';
import { msg91OtpService } from '../../auth/infrastructure/services/msg91-otp.service';
import authRouter from '../../auth/presentation/routes/auth.routes';
import { User, UserStatus } from '../../users/domain/entities/user.entity';
import { UserController } from '../../users/presentation/controllers/user.controller';
import { ShipmentController } from '../../shipments/presentation/controllers/shipment.controller';
import { ReturnController } from '../../returns/presentation/controllers/return.controller';
import { errorHandler } from '../../../presentation/http/middleware/error-handler.middleware';
import { env } from '../../../core/infrastructure/config/env';

function findMongodExecutable(): string | null {
  const candidates = [
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    '/usr/bin/mongod',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

async function waitForPort(port: number, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const sock = net.createConnection({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for port ${port}`);
}

describe('P0 & P1 Audit Regression Suite', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 1. P0: Real MongoDB OrderRepository Round-Trip, Mixed-Rate Tax-Exclusive Invoice & Refund
  // ──────────────────────────────────────────────────────────────────────────
  describe('1. P0 — OrderRepository GST round-trip, mixed-rate tax-exclusive invoice & refund calculator', () => {
    let mongodProc: ChildProcess | null = null;
    let tmpDbDir: string | null = null;
    let mongoConnected = false;

    beforeAll(async () => {
      const mongodBin = findMongodExecutable();
      if (!mongodBin) return;

      const port = await getFreePort();
      tmpDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yox-jest-mongo-'));
      mongodProc = spawn(mongodBin, ['--dbpath', tmpDbDir, '--port', String(port), '--bind_ip', '127.0.0.1', '--quiet'], {
        stdio: 'ignore',
      });
      await waitForPort(port, 35000);
      await mongoose.connect(`mongodb://127.0.0.1:${port}/yox_audit_test`);
      mongoConnected = true;
    }, 45000);

    afterAll(async () => {
      if (mongoConnected) {
        await mongoose.disconnect();
      }
      if (mongodProc && !mongodProc.killed) {
        await new Promise<void>((resolve) => {
          mongodProc!.once('exit', () => resolve());
          mongodProc!.kill('SIGTERM');
          setTimeout(resolve, 3000);
        });
      }
      if (tmpDbDir && fs.existsSync(tmpDbDir)) {
        try {
          fs.rmSync(tmpDbDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          // Best-effort temp cleanup on Windows
        }
      }
    });

    it('persists mixed HSN/taxRatePercent to MongoDB, retrieves via OrderRepository.findById, reconciles tax-exclusive invoice, and calculates line-level return refund', async () => {
      if (!mongoConnected) {
        throw new Error('Local mongod binary is required for real persistence round-trip test');
      }

      const userId = new mongoose.Types.ObjectId().toString();
      await UserModel.create({
        _id: new mongoose.Types.ObjectId(userId),
        fullName: 'Roundtrip Customer',
        email: 'roundtrip@yox.test',
        phone: '9876543210',
        password: 'hashed_password_placeholder',
        roleId: new mongoose.Types.ObjectId().toString(),
        status: 'ACTIVE',
      });

      await SettingsModel.findOneAndUpdate(
        { key: 'store_config' },
        {
          value: {
            storeName: 'YOX Fashion',
            legalName: 'YOX INTERNATIONAL PVT LTD',
            storeAddress: 'Mele Chovva, Kannur, Kerala 670006',
            gstin: '32AAACY1234F1Z5',
            pan: 'AAACY1234F',
            sellerState: 'Kerala',
            sellerStateCode: '32',
            invoicePrefix: 'YOX',
            taxRatePercent: 18,
            isTaxInclusive: false,
            authorizedSignatory: 'Authorized Signatory',
          },
        },
        { upsert: true, new: true }
      );

      // Line 1: ₹1000 @ 5% GST -> tax = ₹50.00 (total ₹1050)
      // Line 2: ₹1000 @ 12% GST -> tax = ₹120.00 (total ₹1120)
      // Order subtotal = 2000, tax = 170, totalAmount = 2170 (tax-exclusive mixed rates!)
      const repo = new OrderRepository();
      const orderEntity = Order.create({
        orderNumber: 'YOX-RT-2001',
        userId,
        items: [
          {
            productId: 'prod-5pct',
            variantId: 'var-5pct',
            productName: 'Cotton Tee 5%',
            sku: 'YOX-TEE-5',
            hsnCode: '6109',
            taxRatePercent: 5,
            quantity: 1,
            unitPrice: 1000,
            discount: 0,
            subtotal: 1000,
          },
          {
            productId: 'prod-12pct',
            variantId: 'var-12pct',
            productName: 'Linen Shirt 12%',
            sku: 'YOX-SHIRT-12',
            hsnCode: '6205',
            taxRatePercent: 12,
            quantity: 1,
            unitPrice: 1000,
            discount: 0,
            subtotal: 1000,
          },
        ],
        subtotal: 2000,
        discount: 0,
        shippingCharge: 0,
        tax: 170,
        totalAmount: 2170,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: 'CONFIRMED',
        shippingAddress: {
          fullName: 'Roundtrip Customer',
          phone: '9876543210',
          streetAddress: '10 MG Road',
          city: 'Kochi',
          state: 'Kerala',
          country: 'India',
          postalCode: '682016',
        },
        pricingSnapshot: {
          taxRatePercent: 18,
          isTaxInclusive: false,
          freeShippingThreshold: 699,
          standardShippingFee: 99,
          shippingMode: 'FREE_ALL',
          eligibleShippingSubtotal: 2000,
          shippingRule: 'FREE_ALL',
          currency: 'INR',
          calculatedAt: new Date(),
        },
      });

      const savedOrder = await repo.save(orderEntity);
      const retrieved = await repo.findById(savedOrder.id);

      expect(retrieved).not.toBeNull();
      expect(retrieved!.items[0].hsnCode).toBe('6109');
      expect(retrieved!.items[0].taxRatePercent).toBe(5);
      expect(retrieved!.items[1].hsnCode).toBe('6205');
      expect(retrieved!.items[1].taxRatePercent).toBe(12);

      // Issue invoice directly from persisted MongoDB order (no mocked orderRepo!)
      const issued = await InvoiceService.getOrIssueInvoiceForOrder(savedOrder.id, { isAdmin: true });
      expect(issued.documentType).toBe('TAX_INVOICE');
      expect(issued.isTaxInclusive).toBe(false);
      expect(issued.lineItems[0].hsnCode).toBe('6109');
      expect(issued.lineItems[0].gstRatePercent).toBe(5);
      expect(issued.lineItems[1].hsnCode).toBe('6205');
      expect(issued.lineItems[1].gstRatePercent).toBe(12);
      expect(issued.summary.totalTaxPaise).toBe(17000);
      expect(issued.summary.grandTotalPaise).toBe(217000);

      // Refund calculator must use line-level taxRatePercent (5% => ₹1050, NOT global 18%)
      const partialRefund = calculateReturnRefundAmount({
        order: retrieved!,
        item: retrieved!.items[0],
        quantity: 1,
        remainingRefundable: retrieved!.totalAmount,
        otherRefundedQty: 0,
      });
      expect(partialRefund).toBe(1050);

      // P1-2A: atomicReserveRefundAmount must allow REFUND_PROCESSING (cancelled paid order awaiting refund)
      await mongoose.connection.db!.collection('orders').updateOne(
        { _id: new mongoose.Types.ObjectId(savedOrder.id) },
        { $set: { paymentStatus: 'REFUND_PROCESSING', orderStatus: 'CANCELLED' } }
      );
      const reserved = await repo.atomicReserveRefundAmount(savedOrder.id, 2170, {
        reservationKey: 'res-cancelled-1',
        returnId: null,
      });
      expect(reserved).toBe(true);
      const excessReserved = await repo.atomicReserveRefundAmount(savedOrder.id, 1, {
        reservationKey: 'res-excess-1',
        returnId: null,
      });
      expect(excessReserved).toBe(false);
    }, 30000);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. P1: Direct Refunds, Returns Route Refunds, Webhook Idempotency & Timeout Safety
  // ──────────────────────────────────────────────────────────────────────────
  describe('2. P1 — Refund Credit Notes, Razorpay Webhook & Ambiguous Timeout Safety', () => {
    it('Direct non-return refund auto-issues missing TAX_INVOICE and issues CREDIT_NOTE', async () => {
      const mockOrder = Order.reconstitute({
        id: 'ord-direct-1',
        orderNumber: 'YOX-DIR-1',
        userId: 'u-1',
        items: [{ productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: 'S1', hsnCode: '6205', taxRatePercent: 12, quantity: 1, unitPrice: 1000, discount: 0, subtotal: 1000 }],
        subtotal: 1000,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1000,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'REFUND_PROCESSING',
        orderStatus: 'CANCELLED',
        paymentId: 'pay_direct_1',
        shippingAddress: { fullName: 'A', phone: '99', streetAddress: '1', city: 'K', state: 'Kerala', country: 'India', postalCode: '682016' },
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const orderRepo: any = {
        findById: jest.fn().mockResolvedValue(mockOrder),
        atomicReserveRefundAmount: jest.fn().mockResolvedValue(true),
        atomicConfirmRefundReservation: jest.fn().mockResolvedValue(true),
        atomicCompleteRefundReservation: jest.fn().mockResolvedValue(true),
        atomicReleaseRefundReservation: jest.fn().mockResolvedValue(true),
        save: jest.fn().mockResolvedValue(mockOrder),
      };
      const refundRepo: any = {
        findByOrderId: jest.fn().mockResolvedValue([]),
        save: jest.fn().mockImplementation(async (r: Refund) => Refund.reconstitute({ ...r.toJSON(), id: r.id || 'rfnd-db-1' })),
      };
      const paymentRepo: any = {
        findByOrderId: jest.fn().mockResolvedValue({ id: 'pay-db-1', transactionId: 'pay_direct_1', refundedAmount: 0, addRefund: jest.fn() }),
        save: jest.fn().mockResolvedValue({}),
      };
      const razorpayService: any = {
        createRefund: jest.fn().mockResolvedValue({ id: 'rfnd_rzp_dir_1', status: 'processed' }),
      };

      const getExistingSpy = jest.spyOn(InvoiceService, 'getExistingInvoice').mockResolvedValue(null);
      const issueTaxSpy = jest.spyOn(InvoiceService, 'getOrIssueInvoiceForOrder').mockResolvedValue({ invoiceNumber: 'YOX-2026-27-000001' } as any);
      const issueCnSpy = jest.spyOn(InvoiceService, 'issueCreditNoteForOrder').mockResolvedValue({ invoiceNumber: 'YOX-CN-2026-27-000001' } as any);

      const useCase = new ProcessRefundUseCase(refundRepo, paymentRepo, {} as any, orderRepo, razorpayService);
      const res = await useCase.execute({ orderId: 'ord-direct-1', amount: 1000, reason: 'Cancelled paid order' });

      expect(res.status).toBe('COMPLETED');
      expect(getExistingSpy).toHaveBeenCalledWith('ord-direct-1', { isAdmin: true }, 'TAX_INVOICE');
      expect(issueTaxSpy).toHaveBeenCalledWith('ord-direct-1', { isAdmin: true });
      expect(issueCnSpy).toHaveBeenCalledWith('ord-direct-1', expect.objectContaining({ refundAmountRupees: 1000 }));
    });

    it('ProcessRefundDirectUseCase preserves PROCESSING and throws ConflictError on ambiguous gateway timeout (no FAILED / no reservation release)', async () => {
      const ret = Return.reconstitute({
        id: 'ret-timeout-1',
        orderId: 'ord-ret-1',
        orderItemId: 'var-1',
        userId: 'u-1',
        quantity: 1,
        reason: 'Size issue',
        status: 'APPROVED',
        images: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const ord = Order.reconstitute({
        id: 'ord-ret-1',
        orderNumber: 'YOX-RET-1',
        userId: 'u-1',
        items: [{ id: 'var-1', productId: 'p1', variantId: 'var-1', productName: 'Shirt', sku: 'S1', quantity: 1, unitPrice: 1000, discount: 0, subtotal: 1000 }],
        subtotal: 1000,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1000,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: 'DELIVERED',
        paymentId: 'pay_ret_1',
        shippingAddress: { fullName: 'A', phone: '99', streetAddress: '1', city: 'K', state: 'Kerala', country: 'India', postalCode: '682016' },
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const returnRepo: any = {
        findById: jest.fn().mockResolvedValue(ret),
        findByOrderId: jest.fn().mockResolvedValue([ret]),
      };
      const orderRepo: any = {
        findById: jest.fn().mockResolvedValue(ord),
        atomicReserveRefundAmount: jest.fn().mockResolvedValue(true),
        atomicConfirmRefundReservation: jest.fn().mockResolvedValue(true),
        atomicReleaseRefundReservation: jest.fn().mockResolvedValue(true),
      };
      const savedStatuses: string[] = [];
      const refundRepo: any = {
        findByReturnId: jest.fn().mockResolvedValue(null),
        findByOrderId: jest.fn().mockResolvedValue([]),
        save: jest.fn().mockImplementation(async (r: Refund) => {
          savedStatuses.push(r.status);
          return Refund.reconstitute({ ...r.toJSON(), id: r.id || 'rfnd-lock-1' });
        }),
      };
      const paymentRepo: any = { findByOrderId: jest.fn().mockResolvedValue({ id: 'pay-1', transactionId: 'pay_ret_1' }) };
      const timeoutErr: any = new Error('ETIMEDOUT');
      timeoutErr.code = 'ETIMEDOUT';
      const razorpayService: any = {
        createRefund: jest.fn().mockRejectedValue(timeoutErr),
        fetchPaymentRefunds: jest.fn().mockResolvedValue([]),
      };

      const uc = new ProcessRefundDirectUseCase(returnRepo, orderRepo, paymentRepo, refundRepo, razorpayService);
      await expect(uc.execute({ id: 'ret-timeout-1', data: { refundAmount: 1000 } })).rejects.toThrow(
        /UNRESOLVED|double payouts/i
      );

      expect(orderRepo.atomicReleaseRefundReservation).not.toHaveBeenCalled();
      expect(savedStatuses).not.toContain('FAILED');
      expect(savedStatuses.every((s) => s === 'PROCESSING')).toBe(true);
    });

    it('HandleRazorpayWebhookUseCase refund.processed completes reservation, issues Credit Note, and ignores duplicate delivery', async () => {
      const ord = Order.reconstitute({
        id: 'ord-wh-1',
        orderNumber: 'YOX-WH-1',
        userId: 'u-1',
        items: [{ id: 'v1', productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: 'S1', quantity: 1, unitPrice: 1200, discount: 0, subtotal: 1200 }],
        subtotal: 1200,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1200,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: 'DELIVERED',
        shippingAddress: { fullName: 'A', phone: '99', streetAddress: '1', city: 'K', state: 'Kerala', country: 'India', postalCode: '682016' },
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      let refundState = Refund.reconstitute({
        id: 'rfnd-wh-1',
        paymentId: 'pay-db-1',
        orderId: 'ord-wh-1',
        returnId: null,
        amount: 1200,
        paymentMethod: 'RAZORPAY',
        gatewayRefundId: 'rfnd_rzp_async_1',
        status: 'PROCESSING',
        reservationKey: 'direct:ord-wh-1:1200',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const refundRepo: any = {
        findByGatewayRefundId: jest.fn().mockImplementation(async () => refundState),
        findByOrderId: jest.fn().mockImplementation(async () => [refundState]),
        save: jest.fn().mockImplementation(async (r: Refund) => {
          refundState = r;
          return r;
        }),
      };
      const orderRepo: any = {
        findById: jest.fn().mockResolvedValue(ord),
        save: jest.fn().mockResolvedValue(ord),
        atomicCompleteRefundReservation: jest.fn().mockResolvedValue(true),
      };
      const paymentRepo: any = {
        findById: jest.fn().mockResolvedValue({ id: 'pay-db-1', refundedAmount: 0, addRefund: jest.fn() }),
        save: jest.fn().mockResolvedValue({}),
      };
      const seenEvents = new Set<string>();
      const deduplicator: any = {
        recordIfNew: jest.fn().mockImplementation(async (entry: { eventId: string }) => {
          if (seenEvents.has(entry.eventId)) return false;
          seenEvents.add(entry.eventId);
          return true;
        }),
        markProcessed: jest.fn().mockResolvedValue(undefined),
        markFailed: jest.fn().mockResolvedValue(undefined),
      };
      const razorpayService: any = { verifyWebhookSignature: jest.fn().mockReturnValue(true) };

      jest.spyOn(InvoiceService, 'getExistingInvoice').mockResolvedValue({ invoiceNumber: 'YOX-2026-27-000010' } as any);
      const issueCnSpy = jest.spyOn(InvoiceService, 'issueCreditNoteForOrder').mockResolvedValue({ invoiceNumber: 'YOX-CN-2026-27-000002' } as any);

      const whUseCase = new HandleRazorpayWebhookUseCase(
        orderRepo,
        {} as any,
        paymentRepo,
        refundRepo,
        {} as any,
        {} as any,
        {} as any,
        razorpayService,
        undefined,
        deduplicator
      );

      const payload = {
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_rzp_async_1', payment_id: 'pay_1', amount: 120000 } } },
      };

      const first = await whUseCase.execute({ rawBody: Buffer.from(JSON.stringify(payload)), signature: 'sig', eventIdHeader: 'evt_1' });
      expect(first.received).toBe(true);
      expect(orderRepo.atomicCompleteRefundReservation).toHaveBeenCalledWith('ord-wh-1', 1200, 'direct:ord-wh-1:1200');
      expect(issueCnSpy).toHaveBeenCalledTimes(1);

      const second = await whUseCase.execute({ rawBody: Buffer.from(JSON.stringify(payload)), signature: 'sig', eventIdHeader: 'evt_1' });
      expect(second.duplicate).toBe(true);
      expect(issueCnSpy).toHaveBeenCalledTimes(1);
    });

    it('Simultaneous ProcessRefundUseCase calls cannot exceed refundable amount, and gateway rejection rolls back reservation', async () => {
      const ord = Order.reconstitute({
        id: 'ord-conc-ref-1',
        orderNumber: 'YOX-CONC-1',
        userId: 'u-1',
        items: [{ id: 'v1', productId: 'p1', variantId: 'v1', productName: 'Jacket', sku: 'J1', hsnCode: '6201', taxRatePercent: 12, quantity: 1, unitPrice: 2000, discount: 0, subtotal: 2000 }],
        subtotal: 2000,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 2000,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: 'DELIVERED',
        paymentId: 'pay_conc_1',
        shippingAddress: { fullName: 'A', phone: '99', streetAddress: '1', city: 'K', state: 'Kerala', country: 'India', postalCode: '682016' },
        placedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      let reservedTotal = 0;
      const storedRefunds: Refund[] = [];
      const orderRepo: any = {
        findById: jest.fn().mockResolvedValue(ord),
        atomicReserveRefundAmount: jest.fn().mockImplementation(async (_oid: string, amt: number) => {
          if (reservedTotal + amt > ord.totalAmount) return false;
          reservedTotal += amt;
          return true;
        }),
        atomicConfirmRefundReservation: jest.fn().mockResolvedValue(true),
        atomicCompleteRefundReservation: jest.fn().mockResolvedValue(true),
        atomicReleaseRefundReservation: jest.fn().mockImplementation(async (_oid: string, amt: number) => {
          reservedTotal = Math.max(0, reservedTotal - amt);
          return true;
        }),
        save: jest.fn().mockResolvedValue(ord),
      };
      const refundRepo: any = {
        findByOrderId: jest.fn().mockImplementation(async () => storedRefunds),
        save: jest.fn().mockImplementation(async (r: Refund) => {
          const out = Refund.reconstitute({ ...r.toJSON(), id: r.id || `rfnd-${storedRefunds.length + 1}` });
          const idx = storedRefunds.findIndex((x) => x.id === out.id);
          if (idx >= 0) storedRefunds[idx] = out;
          else storedRefunds.push(out);
          return out;
        }),
      };
      const paymentRepo: any = {
        findByOrderId: jest.fn().mockResolvedValue({ id: 'pay-1', transactionId: 'pay_conc_1', refundedAmount: 0, addRefund: jest.fn() }),
        save: jest.fn().mockResolvedValue({}),
      };
      let rzpSeq = 0;
      const razorpayService: any = {
        createRefund: jest.fn().mockImplementation(async () => ({ id: `rfnd_rzp_${++rzpSeq}`, status: 'processed' })),
      };
      jest.spyOn(InvoiceService, 'getExistingInvoice').mockResolvedValue({ invoiceNumber: 'YOX-2026-27-000020' } as any);
      jest.spyOn(InvoiceService, 'issueCreditNoteForOrder').mockResolvedValue({ invoiceNumber: 'YOX-CN-2026-27-000010' } as any);

      const uc = new ProcessRefundUseCase(refundRepo, paymentRepo, {} as any, orderRepo, razorpayService);
      const [r1, r2] = await Promise.allSettled([
        uc.execute({ orderId: 'ord-conc-ref-1', amount: 1200, reason: 'Partial 1' }),
        uc.execute({ orderId: 'ord-conc-ref-1', amount: 1200, reason: 'Partial 2' }),
      ]);
      expect([r1, r2].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect([r1, r2].filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(reservedTotal).toBe(1200);

      // Definite gateway rejection rolls back reservation, then remaining ₹800 full refund succeeds
      razorpayService.createRefund.mockRejectedValueOnce(new Error('Gateway rejected: invalid state'));
      await expect(uc.execute({ orderId: 'ord-conc-ref-1', amount: 800, reason: 'Fail first' })).rejects.toThrow(/Razorpay refund failed/i);
      expect(orderRepo.atomicReleaseRefundReservation).toHaveBeenCalled();
      expect(reservedTotal).toBe(1200);

      const remaining = await uc.execute({ orderId: 'ord-conc-ref-1', amount: 800, reason: 'Remaining full' });
      expect(remaining.status).toBe('COMPLETED');
      expect(reservedTotal).toBe(2000);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. P1: Shiprocket HSN (never hardcoded 6203)
  // ──────────────────────────────────────────────────────────────────────────
  describe('3. P1 — ShiprocketService.createAdhocOrder HSN preservation', () => {
    it('uses item HSN when provided and empty string when missing (never invents 6203)', async () => {
      const sr = ShiprocketService.getInstance();
      jest.spyOn(WarehouseService, 'getActivePrimaryWarehouse').mockResolvedValue({
        pickupNickname: 'warehouse',
      } as any);
      let sentBody: any = null;
      jest.spyOn(sr as any, 'request').mockImplementation(async (opts: any) => {
        sentBody = opts.data;
        return { order_id: 1, shipment_id: 2 };
      });

      await sr.createAdhocOrder({
        orderNumber: 'YOX-1',
        orderDate: new Date('2026-12-08'),
        pickupLocation: 'warehouse',
        customerName: 'Arjun',
        customerEmail: 'arjun@yox.test',
        customerPhone: '9876543210',
        shippingAddress: { address: '10 MG Road', city: 'Kochi', state: 'Kerala', country: 'India', postalCode: '682016' },
        items: [
          { name: 'Shirt', sku: 'S1', units: 1, selling_price: 999, hsn: '6205' },
          { name: 'Legacy Tee', sku: 'S2', units: 1, selling_price: 599 },
        ],
        paymentMethod: 'Prepaid',
        subtotal: 1598,
      });

      expect(sentBody.order_items[0].hsn).toBe('6205');
      expect(sentBody.order_items[1].hsn).toBe('');
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. P1: Auth selectionToken single-use jti, MSG91 SHA-256 replay protection & /refresh rate limiter
  // ──────────────────────────────────────────────────────────────────────────
  describe('4. P1 — Auth selectionToken single-use, MSG91 replay rejection & /refresh limiter', () => {
    it('issues a 5-min single-use selectionToken and rejects replay on second attempt', async () => {
      const u1 = User.reconstitute({
        id: 'cust-1',
        fullName: 'Cust One',
        email: 'c1@yox.test',
        phone: '9876543210',
        password: 'h',
        roleId: 'role-cust',
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        tokenVersion: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const u2 = User.reconstitute({
        id: 'cust-2',
        fullName: 'Cust Two',
        email: 'c2@yox.test',
        phone: '9876543210',
        password: 'h',
        roleId: 'role-cust',
        isEmailVerified: true,
        isPhoneVerified: true,
        status: UserStatus.ACTIVE,
        tokenVersion: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      jest.spyOn(msg91OtpService, 'verifyToken').mockResolvedValueOnce({ verified: true, identifier: '919876543210' });

      const userRepo: any = {
        findAllByPhone: jest.fn().mockResolvedValue([u1, u2]),
        findById: jest.fn().mockResolvedValue(u1),
        updateLastLogin: jest.fn().mockResolvedValue(undefined),
      };
      const roleRepo: any = {
        findById: jest.fn().mockResolvedValue({ id: 'role-cust', name: 'CUSTOMER', level: 0, permissions: [] }),
      };

      const loginPhone = new LoginPhoneUseCase(userRepo, roleRepo);
      const firstStep: any = await loginPhone.execute({ phone: '9876543210', verificationToken: 'tok_multi_acct' });
      expect(firstStep.multipleAccounts).toBe(true);
      expect(typeof firstStep.selectionToken).toBe('string');

      const selectUseCase = new LoginPhoneSelectUseCase(userRepo, roleRepo);
      const [s1, s2] = await Promise.allSettled([
        selectUseCase.execute({ selectionToken: firstStep.selectionToken, userId: 'cust-1' }),
        selectUseCase.execute({ selectionToken: firstStep.selectionToken, userId: 'cust-2' }),
      ]);
      const fulfilledSelect = [s1, s2].filter((r) => r.status === 'fulfilled');
      const rejectedSelect = [s1, s2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(fulfilledSelect).toHaveLength(1);
      expect(rejectedSelect).toHaveLength(1);
      expect(rejectedSelect[0].reason.message).toMatch(/already been used|expired/i);

      // Expired selectionToken must also be rejected
      const { signShortLivedAccessToken } = await import('../../../shared/utils/jwt.helper');
      const expiredTok = signShortLivedAccessToken(
        { sub: '9876543210', email: '', role: 'SELECTION', purpose: 'phone_account_selection', jti: 'expired-jti', candidateIds: ['cust-1'] },
        '-10s'
      );
      await expect(selectUseCase.execute({ selectionToken: expiredTok, userId: 'cust-1' })).rejects.toThrow(/expired/i);

      // Production mode fails closed when Redis is unavailable
      const prevEnv = env.NODE_ENV;
      (env as any).NODE_ENV = 'production';
      try {
        const { consumeSelectionTokenJti } = await import('../../auth/application/use-cases/login-phone.use-case');
        await expect(consumeSelectionTokenJti('any-jti')).rejects.toThrow(/unavailable/i);
      } finally {
        (env as any).NODE_ENV = prevEnv;
      }
    });

    it('rejects replayed MSG91 verificationToken even across concurrent calls', async () => {
      const origKey = env.MSG91_AUTH_KEY;
      (env as any).MSG91_AUTH_KEY = 'test-auth-key';
      try {
        jest.spyOn(global, 'fetch').mockResolvedValue({
          ok: true,
          json: async () => ({ message: '919876500000', type: 'success' }),
        } as any);

        const uniqueToken = `msg91_replay_test_${Date.now()}`;
        const [r1, r2] = await Promise.allSettled([
          msg91OtpService.verifyToken(uniqueToken, '9876500000'),
          msg91OtpService.verifyToken(uniqueToken, '9876500000'),
        ]);

        const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
        const rejected = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].reason.message).toMatch(/already been used/i);
      } finally {
        (env as any).MSG91_AUTH_KEY = origKey;
      }
    });

    it('applies rate-limiting middleware on POST /auth/refresh', () => {
      const refreshLayer = (authRouter as any).stack.find((l: any) => l.route?.path === '/refresh');
      expect(refreshLayer).toBeDefined();
      expect(refreshLayer.route.stack.length).toBeGreaterThanOrEqual(2);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. P1: Admin List Query Parameter Zod Validation (NoSQL Injection Defense)
  // ──────────────────────────────────────────────────────────────────────────
  describe('5. P1 — Zod query validation blocks NoSQL operator injection on admin list endpoints', () => {
    it('rejects MongoDB operator objects in UserController.getAll, ShipmentController.getAllShipments, and ReturnController.getAllReturns', async () => {
      const userCtrl = new (UserController as any)({ execute: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any);
      jest.spyOn(userCtrl as any, 'getActorContext').mockResolvedValue({ canManageUsers: true });

      const shipCtrl = new (ShipmentController as any)(
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { execute: jest.fn() } as any
      );
      const retCtrl = new (ReturnController as any)(
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { execute: jest.fn() } as any
      );

      const app = express();
      app.get('/users', (req, _res, next) => { req.user = { id: 'a1', role: 'ADMIN' } as any; next(); }, userCtrl.getAll);
      app.get('/shipments', shipCtrl.getAllShipments);
      app.get('/returns', retCtrl.getAllReturns);
      app.use(errorHandler);

      const srv = http.createServer(app);
      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const { port } = srv.address() as net.AddressInfo;

      try {
        const uRes = await fetch(`http://127.0.0.1:${port}/users?status[$ne]=ACTIVE`);
        expect([400, 422]).toContain(uRes.status);

        const sRes = await fetch(`http://127.0.0.1:${port}/shipments?orderId[$gt]=`);
        expect([400, 422]).toContain(sRes.status);

        const rRes = await fetch(`http://127.0.0.1:${port}/returns?userId[$ne]=abc`);
        expect([400, 422]).toContain(rRes.status);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    });
  });
});
