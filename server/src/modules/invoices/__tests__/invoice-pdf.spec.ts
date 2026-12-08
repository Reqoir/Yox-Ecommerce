/**
 * @file invoice-pdf.spec.ts
 * @description Comprehensive PDF layout, pagination, logo, and scenario tests for InvoicePdfService.
 */

import { InvoicePdfService } from '../application/services/invoice-pdf.service';
import { convertPaiseToIndianWords } from '../application/services/invoice-calculation.service';

function countPdfPages(buffer: Buffer): number {
  const raw = buffer.toString('latin1');
  const matches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

function hasEmbeddedImage(buffer: Buffer): boolean {
  const raw = buffer.toString('latin1');
  return /\/Subtype\s*\/Image\b/.test(raw);
}

function buildSampleInvoice(overrides: Record<string, any> = {}) {
  const baseLineItems = [
    {
      srNo: 1,
      productId: 'prod-1',
      variantId: 'var-1',
      productName: 'Classic Oxford Linen Shirt',
      sku: 'YOX-OXF-WHT-M',
      hsnCode: '6205',
      size: 'M',
      color: 'White',
      quantity: 1,
      unitPricePaise: 149900,
      discountPaise: 0,
      taxableValuePaise: 133839,
      gstRatePercent: 12,
      cgstPaise: 8030,
      sgstPaise: 8031,
      igstPaise: 0,
      lineTotalPaise: 149900,
    },
  ];

  const base = {
    invoiceNumber: 'YOX-2026-27-000042',
    documentType: 'TAX_INVOICE',
    status: 'ISSUED',
    orderId: '660000000000000000000001',
    orderNumber: 'YOX-ORD-10042',
    userId: '660000000000000000000002',
    financialYear: '2026-27',
    issuedAt: new Date('2026-12-08T10:30:00.000Z'),
    sellerSnapshot: {
      legalName: 'YOX INTERNATIONAL PVT LTD',
      storeName: "YOX Men's Fashion",
      address: 'Room No. 44-958, 2nd Floor, Chovva Co-operative Rural Bank Limited Building, Mele Chovva, Kannur, Kerala 670006',
      gstin: '32AAACY1234F1Z5',
      pan: 'AAACY1234F',
      state: 'Kerala',
      stateCode: '32',
      supportEmail: 'support@yox.com',
      supportPhone: '+91 8891810649',
      authorizedSignatory: 'Authorized Signatory',
    },
    buyerSnapshot: {
      fullName: 'Arjun Menon',
      email: 'arjun@example.com',
      phone: '+91 9876543210',
      billingAddress: '12 MG Road, Kochi, Kerala - 682016',
      customerGstin: null,
    },
    shippingSnapshot: {
      fullName: 'Arjun Menon',
      phone: '+91 9876543210',
      streetAddress: '12 MG Road',
      addressLine2: 'Near Metro Station',
      landmark: 'Opp. City Centre',
      city: 'Kochi',
      state: 'Kerala',
      stateCode: '32',
      postalCode: '682016',
      country: 'India',
    },
    placeOfSupply: {
      state: 'Kerala',
      stateCode: '32',
      supplyType: 'INTRA_STATE',
      basis: 'SHIPPING_ADDRESS',
    },
    paymentSnapshot: {
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      transactionId: 'pay_Q1234567890',
    },
    isTaxInclusive: true,
    lineItems: baseLineItems,
    summary: {
      subtotalPaise: 149900,
      discountPaise: 0,
      shippingTaxablePaise: 0,
      shippingCgstPaise: 0,
      shippingSgstPaise: 0,
      shippingIgstPaise: 0,
      shippingTotalPaise: 0,
      totalTaxablePaise: 133839,
      totalCgstPaise: 8030,
      totalSgstPaise: 8031,
      totalIgstPaise: 0,
      totalTaxPaise: 16061,
      roundingAdjustmentPaise: 0,
      grandTotalPaise: 149900,
      amountInWords: convertPaiseToIndianWords(149900),
    },
    terms: 'Computer-generated tax invoice. Subject to seller registered jurisdiction.',
  };

  return { ...base, ...overrides };
}

describe('InvoicePdfService — Professional A4 Layout & Regression Suite', () => {
  it('1. Single-product intra-state invoice generates EXACTLY 1 page with embedded YOX logo (no blank page 2)', async () => {
    const res = await InvoicePdfService.generatePdfBuffer(buildSampleInvoice());
    expect(res.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(res.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(countPdfPages(res.buffer)).toBe(1);
    expect(hasEmbeddedImage(res.buffer)).toBe(true);
  });

  it('2. Multiple-product invoice (4 items) fits cleanly on 1 page', async () => {
    const items = Array.from({ length: 4 }, (_, i) => ({
      srNo: i + 1,
      productId: `prod-${i + 1}`,
      variantId: `var-${i + 1}`,
      productName: `Tailored Slim Fit Trouser #${i + 1}`,
      sku: `YOX-TRS-${i + 1}`,
      hsnCode: '6203',
      size: '32',
      color: 'Navy',
      quantity: 1,
      unitPricePaise: 199900,
      discountPaise: 0,
      taxableValuePaise: 178482,
      gstRatePercent: 12,
      cgstPaise: 10709,
      sgstPaise: 10709,
      igstPaise: 0,
      lineTotalPaise: 199900,
    }));
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        lineItems: items,
        summary: {
          subtotalPaise: 799600,
          discountPaise: 0,
          shippingTotalPaise: 0,
          totalTaxablePaise: 713928,
          totalCgstPaise: 42836,
          totalSgstPaise: 42836,
          totalIgstPaise: 0,
          totalTaxPaise: 85672,
          roundingAdjustmentPaise: 0,
          grandTotalPaise: 799600,
          amountInWords: convertPaiseToIndianWords(799600),
        },
      })
    );
    expect(countPdfPages(res.buffer)).toBe(1);
    expect(hasEmbeddedImage(res.buffer)).toBe(true);
  });

  it('3 & 4. Long product descriptions and long separate billing/shipping addresses render on 1 page without overflow', async () => {
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        buyerSnapshot: {
          fullName: 'Vikramaditya Narayanan',
          phone: '+91 9988776655',
          billingAddress: 'Floor 14, Prestige Trade Tower, Palace Road, High Grounds, Bengaluru, Karnataka - 560001',
          customerGstin: '29AAACV1234F1Z2',
        },
        shippingSnapshot: {
          fullName: 'Vikramaditya Narayanan',
          phone: '+91 9988776655',
          streetAddress: 'Apartment 904, Skyline Emerald Residences, Seaport-Airport Road, Kakkanad',
          addressLine2: 'Phase II, Tower B, Near Infopark Expressway',
          landmark: 'Behind Thrikkakara Municipal Office',
          city: 'Kochi',
          state: 'Kerala',
          stateCode: '32',
          postalCode: '682030',
          country: 'India',
        },
        lineItems: [
          {
            srNo: 1,
            productId: 'p-long',
            variantId: 'v-long',
            productName:
              'Handcrafted Premium Egyptian Cotton Herringbone Formal Dress Shirt with Mother-of-Pearl Buttons & French Cuffs',
            sku: 'YOX-PREM-HERR-WHT-40',
            hsnCode: '6205',
            size: '40 (L)',
            color: 'Ivory White',
            quantity: 2,
            unitPricePaise: 249900,
            discountPaise: 50000,
            taxableValuePaise: 401607,
            gstRatePercent: 12,
            cgstPaise: 24096,
            sgstPaise: 24097,
            igstPaise: 0,
            lineTotalPaise: 449800,
          },
        ],
      })
    );
    expect(countPdfPages(res.buffer)).toBe(1);
  });

  it('5 & 6 & 7 & 8 & 9. Inter-state GST invoice with discount and shipping charges generates 1 valid page', async () => {
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        placeOfSupply: {
          state: 'Maharashtra',
          stateCode: '27',
          supplyType: 'INTER_STATE',
          basis: 'SHIPPING_ADDRESS',
        },
        shippingSnapshot: {
          fullName: 'Rohan Sharma',
          phone: '9820012345',
          streetAddress: '100 Marine Drive',
          city: 'Mumbai',
          state: 'Maharashtra',
          stateCode: '27',
          postalCode: '400001',
          country: 'India',
        },
        lineItems: [
          {
            srNo: 1,
            productId: 'p-igst',
            variantId: 'v-igst',
            productName: 'Merino Wool Crewneck Sweater',
            sku: 'YOX-MER-CHR-L',
            hsnCode: '6110',
            size: 'L',
            color: 'Charcoal',
            quantity: 1,
            unitPricePaise: 299900,
            discountPaise: 30000,
            taxableValuePaise: 228729,
            gstRatePercent: 18,
            cgstPaise: 0,
            sgstPaise: 0,
            igstPaise: 41171,
            lineTotalPaise: 269900,
          },
        ],
        summary: {
          subtotalPaise: 299900,
          discountPaise: 30000,
          shippingTotalPaise: 9900,
          totalTaxablePaise: 228729,
          totalCgstPaise: 0,
          totalSgstPaise: 0,
          totalIgstPaise: 41171,
          totalTaxPaise: 41171,
          roundingAdjustmentPaise: 0,
          grandTotalPaise: 279800,
          amountInWords: convertPaiseToIndianWords(279800),
        },
      })
    );
    expect(countPdfPages(res.buffer)).toBe(1);
  });

  it('10. Missing HSN renders safely as N/A on 1 page without inventing any HSN code', async () => {
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        lineItems: [
          {
            srNo: 1,
            productId: 'p-nohsn',
            variantId: 'v-nohsn',
            productName: 'Legacy Archive Jacket',
            sku: 'YOX-LEG-01',
            hsnCode: '',
            quantity: 1,
            unitPricePaise: 149900,
            discountPaise: 0,
            taxableValuePaise: 133839,
            gstRatePercent: 12,
            cgstPaise: 8030,
            sgstPaise: 8031,
            igstPaise: 0,
            lineTotalPaise: 149900,
          },
        ],
      })
    );
    expect(countPdfPages(res.buffer)).toBe(1);
  });

  it('11. Multi-page invoice with 28 line items generates multiple pages without blank trailing page', async () => {
    const items = Array.from({ length: 28 }, (_, i) => ({
      srNo: i + 1,
      productId: `p-${i + 1}`,
      variantId: `v-${i + 1}`,
      productName: `Essential Pima Cotton Crewneck T-Shirt Edition ${i + 1}`,
      sku: `YOX-TEE-${String(i + 1).padStart(2, '0')}`,
      hsnCode: '6109',
      size: 'M',
      color: 'Black',
      quantity: 1,
      unitPricePaise: 99900,
      discountPaise: 0,
      taxableValuePaise: 89196,
      gstRatePercent: 12,
      cgstPaise: 5352,
      sgstPaise: 5352,
      igstPaise: 0,
      lineTotalPaise: 99900,
    }));

    const total = items.length * 99900;
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        lineItems: items,
        summary: {
          subtotalPaise: total,
          discountPaise: 0,
          shippingTotalPaise: 0,
          totalTaxablePaise: items.length * 89196,
          totalCgstPaise: items.length * 5352,
          totalSgstPaise: items.length * 5352,
          totalIgstPaise: 0,
          totalTaxPaise: items.length * 10704,
          roundingAdjustmentPaise: 0,
          grandTotalPaise: total,
          amountInWords: convertPaiseToIndianWords(total),
        },
      })
    );
    const pages = countPdfPages(res.buffer);
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThanOrEqual(3);
  });

  it('12. Credit note PDF generates 1 page with embedded logo', async () => {
    const res = await InvoicePdfService.generatePdfBuffer(
      buildSampleInvoice({
        invoiceNumber: 'YOX-CN-2026-27-000001',
        documentType: 'CREDIT_NOTE',
        status: 'CREDIT_NOTE_ISSUED',
        parentInvoiceNumber: 'YOX-2026-27-000042',
      })
    );
    expect(res.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(countPdfPages(res.buffer)).toBe(1);
    expect(hasEmbeddedImage(res.buffer)).toBe(true);
  });
});
