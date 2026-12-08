/**
 * @file invoice.service.ts
 * @layer Application › Services
 * @description Centralized, authoritative YOX Tax Invoice & Credit Note service.
 */

import mongoose from 'mongoose';
import { ForbiddenError } from '@core/application/errors/application.error';
import { NotFoundError } from '@core/domain/errors/not-found.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { OrderRepository } from '../../../orders/infrastructure/repositories/order.repository';
import { UserModel } from '../../../users/infrastructure/models/user.model';
import { ProductModel } from '../../../products/infrastructure/models/product.model';
import { SettingsModel } from '../../../settings/infrastructure/models/settings.model';
import { DEFAULT_STORE_CONFIG } from '../../../settings/presentation/controllers/settings.controller';
import { InvoiceModel, IInvoiceDocument, InvoiceDocumentType } from '../../infrastructure/models/invoice.model';
import { InvoiceCounterModel } from '../../infrastructure/models/invoice-counter.model';
import { determinePlaceOfSupply, resolveStateAndCode } from './indian-states.util';
import { calculateInvoiceAmounts } from './invoice-calculation.service';
import { InvoicePdfService } from './invoice-pdf.service';

export function getIndianFinancialYear(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-indexed; April = 3
  const startYear = month >= 3 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function isOrderEligibleForTaxInvoice(order: any): { eligible: boolean; reason?: string } {
  if (!order) return { eligible: false, reason: 'Order not found' };

  const orderStatus = String(order.orderStatus || '').toUpperCase();
  const paymentMethod = String(order.paymentMethod || '').toUpperCase();
  const paymentStatus = String(order.paymentStatus || '').toUpperCase();

  if (orderStatus === 'CANCELLED') {
    return { eligible: false, reason: 'Tax invoice cannot be issued for a cancelled order.' };
  }

  if (paymentMethod === 'COD') {
    const allowedCodStatuses = new Set(['CONFIRMED', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'RETURNED']);
    if (!allowedCodStatuses.has(orderStatus) && paymentStatus !== 'PAID') {
      return { eligible: false, reason: 'Tax invoice will be available once the COD order is confirmed.' };
    }
    return { eligible: true };
  }

  const paidStatuses = new Set(['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REFUND_PROCESSING']);
  if (!paidStatuses.has(paymentStatus)) {
    return { eligible: false, reason: 'Tax invoice is available only after payment is completed.' };
  }

  return { eligible: true };
}

export class InvoiceService {
  private static readonly orderRepo = new OrderRepository();

  private static async findOrderAndCheckAccess(
    orderIdOrNumber: string,
    actor: { userId?: string; isAdmin?: boolean }
  ) {
    let order = null;
    if (/^[0-9a-fA-F]{24}$/.test(orderIdOrNumber)) {
      order = await this.orderRepo.findById(orderIdOrNumber);
    }
    if (!order) {
      order = await this.orderRepo.findByOrderNumber(orderIdOrNumber);
    }
    if (!order) {
      throw new NotFoundError('Order not found');
    }

    if (!actor.isAdmin && (!actor.userId || order.userId !== actor.userId)) {
      throw new ForbiddenError('You do not have permission to access this invoice');
    }

    return order;
  }

  private static async nextInvoiceNumber(
    documentType: InvoiceDocumentType,
    prefix: string,
    financialYear: string
  ): Promise<string> {
    const cleanPrefix = (prefix || 'YOX').replace(/[^A-Z0-9-]/gi, '').toUpperCase() || 'YOX';
    const typeTag = documentType === 'CREDIT_NOTE' ? 'CN' : '';
    const counterKey = `${documentType}:${cleanPrefix}:${financialYear}`;
    const counter = await InvoiceCounterModel.findOneAndUpdate(
      { key: counterKey },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    const seqStr = String(counter.seq).padStart(6, '0');
    return typeTag
      ? `${cleanPrefix}-${typeTag}-${financialYear}-${seqStr}`
      : `${cleanPrefix}-${financialYear}-${seqStr}`;
  }

  public static async getExistingInvoice(
    orderIdOrNumber: string,
    actor: { userId?: string; isAdmin?: boolean },
    documentType: InvoiceDocumentType = 'TAX_INVOICE',
    refundId?: string
  ): Promise<IInvoiceDocument | null> {
    const order = await this.findOrderAndCheckAccess(orderIdOrNumber, actor);
    const query: Record<string, any> = { orderId: order.id, documentType };
    if (documentType === 'CREDIT_NOTE' && refundId) {
      query.refundId = refundId;
    }
    const doc = await InvoiceModel.findOne(query).sort({ issuedAt: -1 }).lean();
    return doc as unknown as IInvoiceDocument | null;
  }

  public static async getOrIssueInvoiceForOrder(
    orderIdOrNumber: string,
    actor: { userId?: string; isAdmin?: boolean }
  ): Promise<IInvoiceDocument> {
    const order = await this.findOrderAndCheckAccess(orderIdOrNumber, actor);

    // Return existing immutable invoice immediately — never regenerate
    const existing = await InvoiceModel.findOne({
      orderId: order.id,
      documentType: 'TAX_INVOICE',
    }).lean();
    if (existing) {
      return existing as unknown as IInvoiceDocument;
    }

    const eligibility = isOrderEligibleForTaxInvoice(order);
    if (!eligibility.eligible) {
      throw new ValidationError(eligibility.reason || 'Order is not eligible for a tax invoice.');
    }

    const storeSetting = await SettingsModel.findOne({ key: 'store_config' }).lean();
    const cfg = { ...DEFAULT_STORE_CONFIG, ...(storeSetting?.value || {}) } as any;

    const legalName = String(cfg.legalName || cfg.storeName || '').trim();
    const sellerAddress = String(cfg.storeAddress || '').trim();
    if (!legalName || !sellerAddress) {
      throw new ValidationError(
        'Store business identity (name and registered address) must be configured in Store Settings before issuing a tax invoice.'
      );
    }

    const pos = determinePlaceOfSupply({
      sellerState: cfg.sellerState,
      sellerStateCode: cfg.sellerStateCode,
      sellerGstin: cfg.gstin,
      shippingState: order.shippingAddress?.state,
    });

    const shippingLoc = resolveStateAndCode(order.shippingAddress?.state);

    // Resolve product HSN / per-product GST overrides if available
    const productIds = Array.from(
      new Set((order.items || []).map((i) => i.productId).filter((id) => /^[0-9a-fA-F]{24}$/.test(String(id))))
    );
    const productMetaById = new Map<string, { hsnCode?: string | null; taxRatePercent?: number | null }>();
    if (productIds.length > 0 && mongoose.connection.readyState === 1) {
      const products = await ProductModel.find({ _id: { $in: productIds } })
        .select('_id hsnCode taxRatePercent')
        .lean();
      for (const p of products as any[]) {
        productMetaById.set(p._id.toString(), {
          hsnCode: p.hsnCode || null,
          taxRatePercent: typeof p.taxRatePercent === 'number' ? p.taxRatePercent : null,
        });
      }
    }

    // Resolve buyer email
    let buyerEmail: string | null = null;
    if (/^[0-9a-fA-F]{24}$/.test(order.userId) && mongoose.connection.readyState === 1) {
      const user = await UserModel.findById(order.userId).select('email').lean();
      buyerEmail = user?.email || null;
    }

    const isTaxInclusive =
      typeof order.pricingSnapshot?.isTaxInclusive === 'boolean'
        ? order.pricingSnapshot.isTaxInclusive
        : Boolean(cfg.isTaxInclusive);
    const defaultTaxRate =
      typeof order.pricingSnapshot?.taxRatePercent === 'number'
        ? order.pricingSnapshot.taxRatePercent
        : Number(cfg.taxRatePercent ?? 18);

    const calc = calculateInvoiceAmounts({
      subtotal: order.subtotal,
      discount: order.discount,
      shippingCharge: order.shippingCharge,
      tax: order.tax,
      totalAmount: order.totalAmount,
      items: order.items,
      isTaxInclusive,
      defaultTaxRatePercent: defaultTaxRate,
      supplyType: pos.supplyType,
      productMetaById,
    });

    const issuedAt = new Date();
    const financialYear = getIndianFinancialYear(issuedAt);
    const invoiceNumber = await this.nextInvoiceNumber('TAX_INVOICE', cfg.invoicePrefix || 'YOX', financialYear);

    const billingAddress = [
      order.shippingAddress?.streetAddress,
      order.shippingAddress?.addressLine2,
      `${order.shippingAddress?.city || ''}, ${order.shippingAddress?.state || ''} - ${order.shippingAddress?.postalCode || ''}`,
      order.shippingAddress?.country || 'India',
    ]
      .filter(Boolean)
      .join(', ');

    try {
      const created = await InvoiceModel.create({
        invoiceNumber,
        documentType: 'TAX_INVOICE',
        status: 'ISSUED',
        orderId: order.id,
        orderNumber: order.orderNumber,
        userId: order.userId,
        financialYear,
        issuedAt,
        sellerSnapshot: {
          legalName,
          storeName: String(cfg.storeName || legalName).trim(),
          address: sellerAddress,
          gstin: String(cfg.gstin || '').trim(),
          pan: String(cfg.pan || '').trim(),
          state: pos.sellerState,
          stateCode: pos.sellerStateCode,
          supportEmail: String(cfg.supportEmail || '').trim(),
          supportPhone: String(cfg.supportPhone || '').trim(),
          authorizedSignatory: String(cfg.authorizedSignatory || 'Authorized Signatory').trim(),
        },
        buyerSnapshot: {
          fullName: order.shippingAddress?.fullName || 'Customer',
          email: buyerEmail,
          phone: order.shippingAddress?.phone || 'N/A',
          billingAddress,
          customerGstin: null,
        },
        shippingSnapshot: {
          fullName: order.shippingAddress?.fullName || 'Customer',
          phone: order.shippingAddress?.phone || 'N/A',
          streetAddress: order.shippingAddress?.streetAddress || '',
          addressLine2: order.shippingAddress?.addressLine2 || null,
          landmark: order.shippingAddress?.landmark || null,
          city: order.shippingAddress?.city || '',
          state: order.shippingAddress?.state || '',
          stateCode: shippingLoc.stateCode,
          postalCode: order.shippingAddress?.postalCode || '',
          country: order.shippingAddress?.country || 'India',
        },
        placeOfSupply: {
          state: pos.placeOfSupplyState,
          stateCode: pos.placeOfSupplyCode,
          supplyType: pos.supplyType,
          basis: pos.basis,
        },
        paymentSnapshot: {
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          transactionId: order.paymentId || null,
        },
        isTaxInclusive,
        lineItems: calc.lineItems,
        summary: calc.summary,
        terms: String(cfg.invoiceTerms || DEFAULT_STORE_CONFIG.invoiceTerms),
      });

      return created.toObject() as IInvoiceDocument;
    } catch (err: any) {
      // Concurrency protection: if another request just created the invoice for this order, return it
      if (err?.code === 11000) {
        const winner = await InvoiceModel.findOne({
          orderId: order.id,
          documentType: 'TAX_INVOICE',
        }).lean();
        if (winner) return winner as unknown as IInvoiceDocument;
      }
      throw err;
    }
  }

  public static async getPdfForOrder(
    orderIdOrNumber: string,
    actor: { userId?: string; isAdmin?: boolean },
    documentType: InvoiceDocumentType = 'TAX_INVOICE'
  ): Promise<{ invoice: IInvoiceDocument; buffer: Buffer }> {
    const invoice =
      documentType === 'CREDIT_NOTE'
        ? await this.getExistingInvoice(orderIdOrNumber, actor, 'CREDIT_NOTE')
        : await this.getOrIssueInvoiceForOrder(orderIdOrNumber, actor);

    if (!invoice) {
      throw new NotFoundError('Requested invoice document has not been issued for this order.');
    }

    const { buffer, checksumSha256 } = await InvoicePdfService.generatePdfBuffer(invoice);

    if (!invoice.pdfChecksum) {
      await InvoiceModel.updateOne(
        { _id: invoice._id, pdfChecksum: null },
        { $set: { pdfChecksum: checksumSha256 } }
      ).catch(() => {});
    }

    return { invoice, buffer };
  }

  public static async issueCreditNoteForOrder(
    orderId: string,
    options: { refundId?: string; refundAmountRupees?: number; reason?: string } = {}
  ): Promise<IInvoiceDocument | null> {
    const parent = await InvoiceModel.findOne({ orderId, documentType: 'TAX_INVOICE' });
    if (!parent) return null;

    const refundKey = (options.refundId || `FULL:${parent.invoiceNumber}`).trim();
    const existingCn = await InvoiceModel.findOne({
      orderId,
      documentType: 'CREDIT_NOTE',
      refundId: refundKey,
    }).lean();
    if (existingCn) return existingCn as unknown as IInvoiceDocument;

    const parentTotalPaise = Number(parent.summary?.grandTotalPaise || 0);
    const requestedPaise =
      typeof options.refundAmountRupees === 'number' && options.refundAmountRupees > 0
        ? Math.min(parentTotalPaise, Math.round(options.refundAmountRupees * 100))
        : parentTotalPaise;

    // Atomically reserve refundable balance on a dedicated ledger key so concurrent partial refunds cannot exceed parentTotalPaise
    const ledgerKey = `CN_RESERVED:${parent.invoiceNumber}`;
    await InvoiceCounterModel.updateOne(
      { key: ledgerKey },
      { $setOnInsert: { seq: 0 } },
      { upsert: true }
    );
    const reserved = await InvoiceCounterModel.findOneAndUpdate(
      { key: ledgerKey, seq: { $lte: parentTotalPaise - requestedPaise } },
      { $inc: { seq: requestedPaise } },
      { new: true }
    );
    if (!reserved) {
      throw new ValidationError(
        'Cumulative credit notes cannot exceed the original Tax Invoice grand total.'
      );
    }

    const ratio = parentTotalPaise > 0 ? requestedPaise / parentTotalPaise : 1;
    const scalePaise = (p: number) => Math.round((p || 0) * ratio);

    const cnLineItems = (parent.lineItems || []).map((item) => {
      const taxableValuePaise = scalePaise(item.taxableValuePaise);
      const cgstPaise = scalePaise(item.cgstPaise);
      const sgstPaise = scalePaise(item.sgstPaise);
      const igstPaise = scalePaise(item.igstPaise);
      return {
        ...item,
        unitPricePaise: scalePaise(item.unitPricePaise),
        discountPaise: scalePaise(item.discountPaise),
        taxableValuePaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        lineTotalPaise: taxableValuePaise + cgstPaise + sgstPaise + igstPaise,
      };
    });

    const totalTaxablePaise = cnLineItems.reduce((s, i) => s + i.taxableValuePaise, 0);
    const totalCgstPaise = cnLineItems.reduce((s, i) => s + i.cgstPaise, 0);
    const totalSgstPaise = cnLineItems.reduce((s, i) => s + i.sgstPaise, 0);
    const totalIgstPaise = cnLineItems.reduce((s, i) => s + i.igstPaise, 0);
    const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
    const shippingTotalPaise = scalePaise(parent.summary?.shippingTotalPaise || 0);

    const { convertPaiseToIndianWords } = await import('./invoice-calculation.service');
    const cnSummary = {
      subtotalPaise: scalePaise(parent.summary?.subtotalPaise || 0),
      discountPaise: scalePaise(parent.summary?.discountPaise || 0),
      shippingTaxablePaise: shippingTotalPaise,
      shippingCgstPaise: 0,
      shippingSgstPaise: 0,
      shippingIgstPaise: 0,
      shippingTotalPaise,
      totalTaxablePaise,
      totalCgstPaise,
      totalSgstPaise,
      totalIgstPaise,
      totalTaxPaise,
      roundingAdjustmentPaise: requestedPaise - (totalTaxablePaise + totalTaxPaise + shippingTotalPaise),
      grandTotalPaise: requestedPaise,
      amountInWords: convertPaiseToIndianWords(requestedPaise),
    };

    const issuedAt = new Date();
    const financialYear = getIndianFinancialYear(issuedAt);
    const prefix = parent.invoiceNumber.split('-')[0] || 'YOX';
    const creditNoteNumber = await this.nextInvoiceNumber('CREDIT_NOTE', prefix, financialYear);

    try {
      const cn = await InvoiceModel.create({
        invoiceNumber: creditNoteNumber,
        documentType: 'CREDIT_NOTE',
        status: 'ISSUED',
        orderId: parent.orderId,
        orderNumber: parent.orderNumber,
        userId: parent.userId,
        financialYear,
        issuedAt,
        refundId: refundKey,
        parentInvoiceNumber: parent.invoiceNumber,
        sellerSnapshot: parent.sellerSnapshot,
        buyerSnapshot: parent.buyerSnapshot,
        shippingSnapshot: parent.shippingSnapshot,
        placeOfSupply: parent.placeOfSupply,
        paymentSnapshot: {
          ...parent.paymentSnapshot,
          paymentStatus: requestedPaise >= parentTotalPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        },
        isTaxInclusive: parent.isTaxInclusive,
        lineItems: cnLineItems,
        summary: cnSummary,
        terms: options.reason
          ? `Credit Note issued against Tax Invoice ${parent.invoiceNumber}. Reason: ${options.reason}`
          : `Credit Note issued against Tax Invoice ${parent.invoiceNumber}.`,
      });

      // Strictly preserve original Tax Invoice immutability — never mutate parent document
      return cn.toObject() as unknown as IInvoiceDocument;
    } catch (err: any) {
      await InvoiceCounterModel.updateOne(
        { key: ledgerKey },
        { $inc: { seq: -requestedPaise } }
      ).catch(() => {});

      if (err?.code === 11000) {
        const winner = await InvoiceModel.findOne({
          orderId,
          documentType: 'CREDIT_NOTE',
          refundId: refundKey,
        }).lean();
        if (winner) return winner as unknown as IInvoiceDocument;
      }
      throw err;
    }
  }

  public static async getCreditNotesForOrder(
    orderIdOrNumber: string,
    actor: { userId?: string; isAdmin?: boolean }
  ): Promise<IInvoiceDocument[]> {
    const order = await this.findOrderAndCheckAccess(orderIdOrNumber, actor);
    const list = await InvoiceModel.find({
      orderId: order.id,
      documentType: 'CREDIT_NOTE',
    })
      .sort({ issuedAt: 1 })
      .lean();
    return list as unknown as IInvoiceDocument[];
  }
}
