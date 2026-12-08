import http from 'node:http';
import express from 'express';
import { calculateInvoiceAmounts, convertPaiseToIndianWords } from '../application/services/invoice-calculation.service';
import { determinePlaceOfSupply } from '../application/services/indian-states.util';
import { InvoicePdfService } from '../application/services/invoice-pdf.service';
import { InvoiceService, getIndianFinancialYear, isOrderEligibleForTaxInvoice } from '../application/services/invoice.service';
import { InvoiceModel } from '../infrastructure/models/invoice.model';
import { InvoiceCounterModel } from '../infrastructure/models/invoice-counter.model';
import { SettingsModel } from '../../settings/infrastructure/models/settings.model';
import { OrderRepository } from '../../orders/infrastructure/repositories/order.repository';
import { RoleRepository } from '../../roles/infrastructure/repositories/role.repository';
import { AuditLogService } from '../../audit-logs/application/services/audit-log.service';
import { invoiceRouter } from '../presentation/routes/invoice.routes';
import { errorHandler } from '../../../presentation/http/middleware/error-handler.middleware';

jest.mock('../../../core/infrastructure/database/redis/connection', () => ({
  isRedisConnected: () => false,
}));

jest.mock('../../../presentation/http/middleware/require-auth.middleware', () => ({
  requireAuth: (req: any, res: any, next: any) => {
    const authHeader = req.headers['x-test-user'];
    if (!authHeader) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    req.user = JSON.parse(String(authHeader));
    next();
  },
}));

describe('Centralized YOX Tax Invoice, GST & Security Suite', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('1. GST Place of Supply & Calculation Reconciliation', () => {
    it('determines INTRA_STATE for Kerala -> Kerala and INTER_STATE for Kerala -> Maharashtra', () => {
      const intra = determinePlaceOfSupply({
        sellerState: 'Kerala',
        sellerStateCode: '32',
        shippingState: 'Kerala',
      });
      expect(intra.supplyType).toBe('INTRA_STATE');
      expect(intra.placeOfSupplyCode).toBe('32');

      const inter = determinePlaceOfSupply({
        sellerState: 'Kerala',
        sellerStateCode: '32',
        shippingState: 'Maharashtra',
      });
      expect(inter.supplyType).toBe('INTER_STATE');
      expect(inter.placeOfSupplyCode).toBe('27');
    });

    it('calculates tax-inclusive intra-state CGST + SGST without double taxation', () => {
      const out = calculateInvoiceAmounts({
        subtotal: 1999,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1999,
        isTaxInclusive: true,
        defaultTaxRatePercent: 18,
        supplyType: 'INTRA_STATE',
        items: [
          {
            productId: 'p1',
            variantId: 'v1',
            productName: 'Oxford Shirt',
            sku: 'OXF-1',
            quantity: 1,
            unitPrice: 1999,
            subtotal: 1999,
          },
        ],
      });

      expect(out.summary.grandTotalPaise).toBe(199900);
      expect(out.summary.totalTaxablePaise + out.summary.totalTaxPaise).toBe(199900);
      expect(out.summary.totalCgstPaise + out.summary.totalSgstPaise).toBe(out.summary.totalTaxPaise);
      expect(out.summary.totalIgstPaise).toBe(0);
      // Historical item without HSN must remain empty rather than inventing '6203'
      expect(out.lineItems[0].hsnCode).toBe('');
    });

    it('calculates tax-exclusive inter-state IGST with multi-rate items, discount allocation, and shipping', () => {
      // p1: 1000 - 100 = 900 + 5% (45) = 945
      // p2: 2000 - 200 = 1800 + 12% (216) = 2016
      // shipping: 99 -> total = 945 + 2016 + 99 = 3060
      const out = calculateInvoiceAmounts({
        subtotal: 3000,
        discount: 300,
        shippingCharge: 99,
        tax: 261,
        totalAmount: 3060,
        isTaxInclusive: false,
        defaultTaxRatePercent: 18,
        supplyType: 'INTER_STATE',
        items: [
          { productId: 'p1', variantId: 'v1', productName: 'Cotton Tee', sku: 'T1', hsnCode: '6205', taxRatePercent: 5, quantity: 1, unitPrice: 1000, discount: 100, subtotal: 1000 },
          { productId: 'p2', variantId: 'v2', productName: 'Chino Trouser', sku: 'C1', hsnCode: '6203', taxRatePercent: 12, quantity: 1, unitPrice: 2000, discount: 200, subtotal: 2000 },
        ],
      });

      expect(out.lineItems[0].hsnCode).toBe('6205');
      expect(out.lineItems[0].gstRatePercent).toBe(5);
      expect(out.lineItems[0].igstPaise).toBe(4500);
      expect(out.lineItems[1].hsnCode).toBe('6203');
      expect(out.lineItems[1].gstRatePercent).toBe(12);
      expect(out.lineItems[1].igstPaise).toBe(21600);
      expect(out.summary.totalCgstPaise).toBe(0);
      expect(out.summary.totalSgstPaise).toBe(0);
      expect(out.summary.totalIgstPaise).toBe(26100);
      expect(out.summary.grandTotalPaise).toBe(306000);
      expect(out.summary.roundingAdjustmentPaise).toBe(0);
    });

    it('converts paise amounts into Indian Rupees in words accurately', () => {
      expect(convertPaiseToIndianWords(471882)).toBe('Four Thousand Seven Hundred Eighteen Rupees and Eighty Two Paise Only');
      expect(convertPaiseToIndianWords(199900)).toBe('One Thousand Nine Hundred Ninety Nine Rupees Only');
    });
  });

  describe('2. Eligibility, Financial Year, Immutable Snapshots & Numbering', () => {
    it('blocks invoice issuance for unpaid Razorpay, unconfirmed COD, and cancelled orders', () => {
      expect(isOrderEligibleForTaxInvoice({ orderStatus: 'PLACED', paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' }).eligible).toBe(false);
      expect(isOrderEligibleForTaxInvoice({ orderStatus: 'PLACED', paymentMethod: 'COD', paymentStatus: 'PENDING' }).eligible).toBe(false);
      expect(isOrderEligibleForTaxInvoice({ orderStatus: 'CANCELLED', paymentMethod: 'RAZORPAY', paymentStatus: 'PAID' }).eligible).toBe(false);
      expect(isOrderEligibleForTaxInvoice({ orderStatus: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'PENDING' }).eligible).toBe(true);
      expect(isOrderEligibleForTaxInvoice({ orderStatus: 'PLACED', paymentMethod: 'RAZORPAY', paymentStatus: 'PAID' }).eligible).toBe(true);
    });

    it('computes Indian Financial Year (Apr–Mar) correctly', () => {
      expect(getIndianFinancialYear(new Date('2026-04-01T10:00:00Z'))).toBe('2026-27');
      expect(getIndianFinancialYear(new Date('2027-03-31T10:00:00Z'))).toBe('2026-27');
    });

    it('returns existing immutable invoice without regenerating when Store Settings change later', async () => {
      const existingInvoice = {
        _id: 'inv-1',
        invoiceNumber: 'YOX-2026-27-000001',
        documentType: 'TAX_INVOICE',
        orderId: '507f1f77bcf86cd799439011',
        orderNumber: 'YOX-1001',
        userId: 'cust-1',
        sellerSnapshot: { legalName: 'OLD LEGAL NAME', gstin: '32OLDGSTIN0001Z1' },
      };

      jest.spyOn(OrderRepository.prototype, 'findById').mockResolvedValue({
        id: '507f1f77bcf86cd799439011',
        orderNumber: 'YOX-1001',
        userId: 'cust-1',
      } as any);
      jest.spyOn(InvoiceModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue(existingInvoice),
      } as any);
      const counterSpy = jest.spyOn(InvoiceCounterModel, 'findOneAndUpdate');

      const result = await InvoiceService.getOrIssueInvoiceForOrder('507f1f77bcf86cd799439011', {
        userId: 'cust-1',
        isAdmin: false,
      });

      expect(result.invoiceNumber).toBe('YOX-2026-27-000001');
      expect(result.sellerSnapshot.legalName).toBe('OLD LEGAL NAME');
      expect(counterSpy).not.toHaveBeenCalled();
    });

    it('issues from product and seller snapshots, and requires a configured legal name/address', async () => {
      const orderId = '507f1f77bcf86cd799439012';
      const order = {
        id: orderId,
        orderNumber: 'YOX-1002',
        userId: 'cust-1',
        orderStatus: 'CONFIRMED',
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        subtotal: 1000,
        discount: 100,
        shippingCharge: 0,
        tax: 45,
        totalAmount: 945,
        shippingAddress: {
          fullName: 'Customer', phone: '9876543210', streetAddress: 'Road', city: 'Mumbai',
          state: 'Maharashtra', country: 'India', postalCode: '400001',
        },
        pricingSnapshot: { taxRatePercent: 18, isTaxInclusive: false },
        items: [{
          productId: 'product-1', variantId: 'variant-1', productName: 'Cotton Tee', sku: 'TEE-1',
          quantity: 1, unitPrice: 1000, discount: 100, subtotal: 1000, hsnCode: '6205', taxRatePercent: 5,
        }],
      };
      jest.spyOn(OrderRepository.prototype, 'findById').mockResolvedValue(order as any);
      jest.spyOn(InvoiceModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      } as any);
      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          value: {
            legalName: 'YOX Fashion Private Limited',
            storeName: 'YOX',
            storeAddress: 'Kannur, Kerala',
            sellerState: 'Kerala',
            sellerStateCode: '32',
            invoicePrefix: 'YFX',
            invoiceTerms: 'Saved terms',
            taxRatePercent: 18,
            isTaxInclusive: true,
          },
        }),
      } as any);
      jest.spyOn(InvoiceCounterModel, 'findOneAndUpdate').mockResolvedValue({ seq: 4 } as any);
      let createdPayload: any;
      jest.spyOn(InvoiceModel, 'create').mockImplementation(async (payload: any) => {
        createdPayload = payload;
        return { toObject: () => ({ ...payload, _id: 'invoice-2' }) } as any;
      });
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({
        recordCritical: jest.fn(async () => ({})),
      } as any);

      const created = await InvoiceService.getOrIssueInvoiceForOrder(orderId, { isAdmin: true });
      expect(createdPayload.invoiceNumber).toMatch(/^YFX-\d{4}-\d{2}-000004$/);
      expect(createdPayload.sellerSnapshot.legalName).toBe('YOX Fashion Private Limited');
      expect(createdPayload.terms).toBe('Saved terms');
      expect(createdPayload.lineItems[0]).toEqual(expect.objectContaining({ hsnCode: '6205', gstRatePercent: 5, igstPaise: 4500 }));
      expect(created.invoiceNumber).toMatch(/^YFX-\d{4}-\d{2}-000004$/);

      jest.restoreAllMocks();
      jest.spyOn(OrderRepository.prototype, 'findById').mockResolvedValue(order as any);
      jest.spyOn(InvoiceModel, 'findOne').mockReturnValue({ lean: jest.fn().mockResolvedValue(null) } as any);
      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({ value: { storeName: 'YOX', storeAddress: 'old default address' } }),
      } as any);
      await expect(InvoiceService.getOrIssueInvoiceForOrder(orderId, { isAdmin: true }))
        .rejects.toThrow(/legal company name and registered business address/i);
    });
  });

  describe('3. PDFKit Generation (Single-Page & Multi-Page)', () => {
    it('generates a valid multi-page %PDF- buffer with SHA-256 checksum', async () => {
      const lineItems = Array.from({ length: 28 }, (_, i) => ({
        srNo: i + 1,
        productId: `p-${i}`,
        variantId: `v-${i}`,
        productName: `Premium Cotton Apparel Item #${i + 1}`,
        sku: `SKU-${i + 1}`,
        hsnCode: '6205',
        quantity: 1,
        unitPricePaise: 100000,
        discountPaise: 0,
        taxableValuePaise: 84746,
        gstRatePercent: 18,
        cgstPaise: 7627,
        sgstPaise: 7627,
        igstPaise: 0,
        lineTotalPaise: 100000,
      }));

      const { buffer, checksumSha256 } = await InvoicePdfService.generatePdfBuffer({
        invoiceNumber: 'YOX-2026-27-000042',
        documentType: 'TAX_INVOICE',
        orderNumber: 'YOX-1042',
        issuedAt: new Date(),
        isTaxInclusive: true,
        sellerSnapshot: {
          legalName: 'YOX INTERNATIONAL PVT LTD',
          storeName: "YOX Men's Fashion",
          address: 'Room No. 44-958, Mele Chovva, Kannur, Kerala 670006',
          gstin: '32AAACY1234F1Z5',
          pan: 'AAACY1234F',
          state: 'Kerala',
          stateCode: '32',
          supportEmail: 'support@yoxfashion.com',
          supportPhone: '8891810649',
          authorizedSignatory: 'Authorized Signatory',
        },
        buyerSnapshot: { fullName: 'Test Buyer', phone: '9876543210', billingAddress: 'Kannur, Kerala' },
        shippingSnapshot: {
          fullName: 'Test Buyer',
          phone: '9876543210',
          streetAddress: '100 Main Road',
          city: 'Kannur',
          state: 'Kerala',
          stateCode: '32',
          postalCode: '670001',
          country: 'India',
        },
        placeOfSupply: { state: 'Kerala', stateCode: '32', supplyType: 'INTRA_STATE', basis: 'DELIVERY' },
        paymentSnapshot: { paymentMethod: 'RAZORPAY', paymentStatus: 'PAID', transactionId: 'pay_test_42' },
        lineItems,
        summary: {
          subtotalPaise: 2800000,
          discountPaise: 0,
          shippingTaxablePaise: 0,
          shippingTotalPaise: 0,
          totalTaxablePaise: 2372888,
          totalCgstPaise: 213556,
          totalSgstPaise: 213556,
          totalIgstPaise: 0,
          totalTaxPaise: 427112,
          roundingAdjustmentPaise: 0,
          grandTotalPaise: 2800000,
          amountInWords: convertPaiseToIndianWords(2800000),
        },
        terms: 'Computer-generated tax invoice.',
      });

      expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(buffer.length).toBeGreaterThan(2000);
      expect(checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('4. HTTP Security, Ownership (IDOR), RBAC & Document Isolation', () => {
    it('enforces 401/403 ownership, rejects invalid types/paths, and serves PDF with no-store headers', async () => {
      const app = express();
      app.use(express.json());
      app.use('/api/v1/invoices', invoiceRouter);
      app.use(errorHandler);

      jest.spyOn(RoleRepository.prototype, 'findById').mockImplementation(async (id: string) => {
        if (id === 'CUSTOMER' || id === 'staff-no-perm') {
          return { name: 'CUSTOMER', hasPermission: () => false } as any;
        }
        return { name: 'ADMIN', hasPermission: () => true } as any;
      });
      jest.spyOn(AuditLogService, 'getInstance').mockReturnValue({ record: jest.fn().mockResolvedValue(undefined) } as any);

      const orderId = '507f1f77bcf86cd799439011';
      jest.spyOn(OrderRepository.prototype, 'findById').mockResolvedValue({
        id: orderId,
        orderNumber: 'YOX-9001',
        userId: 'cust-owner',
        subtotal: 1999,
        discount: 0,
        shippingCharge: 0,
        tax: 0,
        totalAmount: 1999,
        paymentMethod: 'RAZORPAY',
        paymentStatus: 'PAID',
        orderStatus: 'CONFIRMED',
        shippingAddress: {
          fullName: 'Owner',
          phone: '9876543210',
          streetAddress: '100 Marine Drive',
          city: 'Kannur',
          state: 'Kerala',
          postalCode: '670001',
          country: 'India',
        },
        items: [{ productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: 'S1', quantity: 1, unitPrice: 1999, subtotal: 1999 }],
      } as any);

      jest.spyOn(SettingsModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          value: {
            storeName: "YOX Men's Fashion",
            legalName: 'YOX INTERNATIONAL PVT LTD',
            storeAddress: 'Kannur, Kerala',
            sellerState: 'Kerala',
            sellerStateCode: '32',
            taxRatePercent: 18,
            isTaxInclusive: true,
          },
        }),
      } as any);

      jest.spyOn(InvoiceModel, 'findOne').mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: 'inv-9001',
          invoiceNumber: 'YOX-2026-27-000001',
          documentType: 'TAX_INVOICE',
          status: 'ISSUED',
          orderId,
          orderNumber: 'YOX-9001',
          userId: 'cust-owner',
          issuedAt: new Date(),
          isTaxInclusive: true,
          sellerSnapshot: { legalName: 'YOX INTERNATIONAL PVT LTD', storeName: 'YOX', address: 'Kannur', gstin: '', pan: '', state: 'Kerala', stateCode: '32', supportEmail: '', supportPhone: '', authorizedSignatory: 'Authorized Signatory' },
          buyerSnapshot: { fullName: 'Owner', phone: '9876543210', billingAddress: 'Kannur' },
          shippingSnapshot: { fullName: 'Owner', phone: '9876543210', streetAddress: '100 Marine Drive', city: 'Kannur', state: 'Kerala', stateCode: '32', postalCode: '670001', country: 'India' },
          placeOfSupply: { state: 'Kerala', stateCode: '32', supplyType: 'INTRA_STATE', basis: 'DELIVERY' },
          paymentSnapshot: { paymentMethod: 'RAZORPAY', paymentStatus: 'PAID' },
          lineItems: [{ srNo: 1, productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: 'S1', hsnCode: '6205', quantity: 1, unitPricePaise: 199900, discountPaise: 0, taxableValuePaise: 169407, gstRatePercent: 18, cgstPaise: 15246, sgstPaise: 15247, igstPaise: 0, lineTotalPaise: 199900 }],
          summary: { subtotalPaise: 199900, discountPaise: 0, shippingTaxablePaise: 0, shippingTotalPaise: 0, totalTaxablePaise: 169407, totalCgstPaise: 15246, totalSgstPaise: 15247, totalIgstPaise: 0, totalTaxPaise: 30493, roundingAdjustmentPaise: 0, grandTotalPaise: 199900, amountInWords: 'One Thousand Nine Hundred Ninety Nine Rupees Only' },
          terms: 'Computer-generated tax invoice.',
          pdfChecksum: 'abc',
        }),
      } as any);
      jest.spyOn(InvoiceModel, 'findById').mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({ pdfData: Buffer.from('%PDF-test-artifact'), pdfChecksum: null }),
        }),
      } as any);

      const server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const { port } = server.address() as any;
      const base = `http://127.0.0.1:${port}/api/v1/invoices`;

      try {
        // 1. Unauthenticated -> 401
        const unauth = await fetch(`${base}/order/${orderId}/pdf`);
        expect(unauth.status).toBe(401);

        // 2. Different customer (IDOR) -> 403
        const idor = await fetch(`${base}/order/${orderId}/pdf`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'cust-other', role: 'CUSTOMER' }) },
        });
        expect(idor.status).toBe(403);

        // 3. Invalid document type -> rejected
        const badType = await fetch(`${base}/order/${orderId}/pdf?type=SHIPROCKET_LABEL`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'cust-owner', role: 'CUSTOMER' }) },
        });
        expect(badType.status).toBeGreaterThanOrEqual(400);

        // 4. Path traversal -> rejected
        const trav = await fetch(`${base}/order/..%2Fetc%2Fpasswd/pdf`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'cust-owner', role: 'CUSTOMER' }) },
        });
        expect(trav.status).toBeGreaterThanOrEqual(400);

        // 5. Owner downloads authoritative PDF -> 200 application/pdf + no-store
        const okOwner = await fetch(`${base}/order/${orderId}/pdf`, {
          headers: { 'x-test-user': JSON.stringify({ id: 'cust-owner', role: 'CUSTOMER' }) },
        });
        expect(okOwner.status).toBe(200);
        expect(okOwner.headers.get('content-type')).toContain('application/pdf');
        expect(okOwner.headers.get('cache-control')).toContain('no-store');
        const pdfBuf = Buffer.from(await okOwner.arrayBuffer());
        expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      } finally {
        server.close();
      }
    });
  });

  describe('5. Multiple Partial Refunds (Credit Notes) & Financial Reconciliation Guard', () => {
    it('defines uniq_tax_invoice_per_order and uniq_credit_note_per_refund partial unique indexes', () => {
      const indexes = InvoiceModel.schema.indexes();
      const taxIdx = indexes.find(([, opts]) => opts?.name === 'uniq_tax_invoice_per_order');
      const cnIdx = indexes.find(([, opts]) => opts?.name === 'uniq_credit_note_per_refund');
      expect(taxIdx?.[1]).toEqual(
        expect.objectContaining({
          unique: true,
          partialFilterExpression: { documentType: 'TAX_INVOICE' },
        })
      );
      expect(cnIdx?.[1]).toEqual(
        expect.objectContaining({
          unique: true,
          partialFilterExpression: { documentType: 'CREDIT_NOTE', refundId: { $type: 'string' } },
        })
      );
    });

    it('rejects financial reconciliation mismatch beyond rounding tolerance instead of silently adjusting totals', () => {
      expect(() =>
        calculateInvoiceAmounts({
          subtotal: 1000,
          discount: 0,
          shippingCharge: 0,
          tax: 180,
          totalAmount: 1500, // Mismatch: 1000 + 180 = 1180 != 1500
          isTaxInclusive: false,
          defaultTaxRatePercent: 18,
          supplyType: 'INTRA_STATE',
          items: [
            { productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: 'S1', quantity: 1, unitPrice: 1000, subtotal: 1000 },
          ],
        })
      ).toThrow(/Financial reconciliation failed/i);
    });

    it('enforces atomic concurrency safety for simultaneous partial credit notes and preserves parent invoice immutability', async () => {
      const parentDoc = {
        _id: 'inv-parent-1',
        invoiceNumber: 'YOX-2026-27-000010',
        documentType: 'TAX_INVOICE',
        status: 'ISSUED',
        orderId: 'ord-multi-cn',
        orderNumber: 'YOX-1010',
        userId: 'cust-1',
        isTaxInclusive: true,
        sellerSnapshot: { legalName: 'YOX INTERNATIONAL PVT LTD', storeName: 'YOX', address: 'Kannur', gstin: '', pan: '', state: 'Kerala', stateCode: '32', supportEmail: '', supportPhone: '', authorizedSignatory: 'Authorized Signatory' },
        buyerSnapshot: { fullName: 'Buyer', phone: '9876543210', billingAddress: 'Kannur' },
        shippingSnapshot: { fullName: 'Buyer', phone: '9876543210', streetAddress: 'Road', city: 'Kannur', state: 'Kerala', stateCode: '32', postalCode: '670001', country: 'India' },
        placeOfSupply: { state: 'Kerala', stateCode: '32', supplyType: 'INTRA_STATE', basis: 'DELIVERY' },
        paymentSnapshot: { paymentMethod: 'RAZORPAY', paymentStatus: 'PAID' },
        lineItems: [
          { srNo: 1, productId: 'p1', variantId: 'v1', productName: 'Item 1', sku: 'S1', hsnCode: '', quantity: 1, unitPricePaise: 200000, discountPaise: 0, taxableValuePaise: 169492, gstRatePercent: 18, cgstPaise: 15254, sgstPaise: 15254, igstPaise: 0, lineTotalPaise: 200000 },
        ],
        summary: { subtotalPaise: 200000, discountPaise: 0, shippingTaxablePaise: 0, shippingTotalPaise: 0, totalTaxablePaise: 169492, totalCgstPaise: 15254, totalSgstPaise: 15254, totalIgstPaise: 0, totalTaxPaise: 30508, roundingAdjustmentPaise: 0, grandTotalPaise: 200000, amountInWords: 'Two Thousand Rupees Only' },
      };

      // Simulate in-memory atomic counter state for simultaneous requests
      const ledgerState = new Map<string, number>();
      let seqCounter = 0;

      jest.spyOn(InvoiceModel, 'findOne').mockImplementation((query: any) => {
        if (query?.documentType === 'TAX_INVOICE') {
          return Promise.resolve(parentDoc) as any;
        }
        return { lean: jest.fn().mockResolvedValue(null) } as any;
      });
      jest.spyOn(InvoiceCounterModel, 'updateOne').mockImplementation((async (filter: any) => {
        if (!ledgerState.has(filter.key)) ledgerState.set(filter.key, 0);
        return {} as any;
      }) as any);
      jest.spyOn(InvoiceCounterModel, 'findOneAndUpdate').mockImplementation((async (filter: any, update: any) => {
        if (filter.key.startsWith('CN_RESERVED:')) {
          const cur = ledgerState.get(filter.key) || 0;
          const maxAllowed = filter.seq?.$lte ?? Number.MAX_SAFE_INTEGER;
          if (cur > maxAllowed) return null;
          const next = cur + (update.$inc?.seq || 0);
          ledgerState.set(filter.key, next);
          return { key: filter.key, seq: next } as any;
        }
        seqCounter += 1;
        return { seq: seqCounter } as any;
      }) as any);
      jest.spyOn(InvoiceModel, 'create').mockImplementation(async (doc: any) => ({
        toObject: () => doc,
      }) as any);
      const parentUpdateSpy = jest.spyOn(InvoiceModel, 'updateOne');

      // Two simultaneous partial refund requests of ₹1,500 each against a ₹2,000 invoice
      const settled = await Promise.allSettled([
        InvoiceService.issueCreditNoteForOrder('ord-multi-cn', { refundId: 'rfnd_sim_1', refundAmountRupees: 1500 }),
        InvoiceService.issueCreditNoteForOrder('ord-multi-cn', { refundId: 'rfnd_sim_2', refundAmountRupees: 1500 }),
      ]);

      const fulfilled = settled.filter((r) => r.status === 'fulfilled');
      const rejected = settled.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(String((rejected[0] as PromiseRejectedResult).reason?.message)).toMatch(/cannot exceed/i);
      expect(ledgerState.get('CN_RESERVED:YOX-2026-27-000010')).toBe(150000);
      // Original Tax Invoice must NEVER be mutated
      expect(parentUpdateSpy).not.toHaveBeenCalled();
    });
  });
});
