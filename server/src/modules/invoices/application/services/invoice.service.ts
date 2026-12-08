/**
 * @file invoice.service.ts
 * @layer Application › Services
 * @description Centralized, authoritative YOX Tax Invoice & Credit Note service.
 */

import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { ForbiddenError } from '@core/application/errors/application.error';
import { NotFoundError } from '@core/domain/errors/not-found.error';
import { ValidationError } from '@core/domain/errors/validation.error';
import { OrderRepository } from '../../../orders/infrastructure/repositories/order.repository';
import { UserModel } from '../../../users/infrastructure/models/user.model';
import { SettingsModel } from '../../../settings/infrastructure/models/settings.model';
import { DEFAULT_STORE_CONFIG } from '../../../settings/presentation/controllers/settings.controller';
import { InvoiceModel, IInvoiceDocument, IInvoiceLineItem, InvoiceDocumentType } from '../../infrastructure/models/invoice.model';
import { InvoiceCounterModel } from '../../infrastructure/models/invoice-counter.model';
import { determinePlaceOfSupply, resolveStateAndCode } from './indian-states.util';
import { calculateInvoiceAmounts } from './invoice-calculation.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';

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

    const legalName = String(storeSetting?.value?.legalName || '').trim();
    const sellerAddress = String(storeSetting?.value?.storeAddress || '').trim();
    if (!legalName || !sellerAddress) {
      throw new ValidationError(
        'Legal company name and registered business address must be configured in Store Settings before issuing a tax invoice.'
      );
    }

    const pos = determinePlaceOfSupply({
      sellerState: cfg.sellerState,
      sellerStateCode: cfg.sellerStateCode,
      sellerGstin: cfg.gstin,
      shippingState: order.shippingAddress?.state,
    });

    const shippingLoc = resolveStateAndCode(order.shippingAddress?.state);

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

      const invoice = created.toObject() as IInvoiceDocument;
      try {
        await AuditLogService.getInstance()?.recordCritical({
          actorId: actor.userId || 'SYSTEM',
          actorRole: actor.isAdmin ? 'ADMIN' : actor.userId ? 'CUSTOMER' : 'SYSTEM',
          action: 'TAX_INVOICE_ISSUED',
          resourceType: 'Invoice',
          resourceId: invoice.invoiceNumber,
          description: `Issued Tax Invoice ${invoice.invoiceNumber} for order ${invoice.orderNumber}`,
          after: { orderId: invoice.orderId, invoiceNumber: invoice.invoiceNumber, issuedAt },
        });
      } catch (auditError: any) {
        console.error('[InvoiceAudit] Failed to record tax invoice issuance:', auditError?.message);
      }
      return invoice;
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

    const persisted = await InvoiceModel.findById(invoice._id).select('+pdfData').lean();
    const storedPdf = persisted?.pdfData
      ? Buffer.isBuffer(persisted.pdfData)
        ? persisted.pdfData
        : Buffer.from((persisted.pdfData as any).buffer || persisted.pdfData)
      : null;
    if (storedPdf) {
      const actualChecksum = createHash('sha256').update(storedPdf).digest('hex');
      if (persisted?.pdfChecksum && persisted.pdfChecksum !== actualChecksum) {
        throw new ValidationError('Stored invoice PDF failed its integrity check. Contact support.');
      }
      return { invoice, buffer: storedPdf };
    }

    const generated = await InvoicePdfService.generatePdfBuffer(invoice);
    await InvoiceModel.updateOne(
      { _id: invoice._id, $or: [{ pdfData: null }, { pdfData: { $exists: false } }] },
      { $set: { pdfData: generated.buffer, pdfChecksum: generated.checksumSha256 } }
    ).catch(() => {});
    const winner = await InvoiceModel.findById(invoice._id).select('+pdfData').lean();
    const winnerBytes = winner?.pdfData
      ? Buffer.isBuffer(winner.pdfData)
        ? winner.pdfData
        : Buffer.from((winner.pdfData as any).buffer || winner.pdfData)
      : generated.buffer;
    if (winner?.pdfChecksum && createHash('sha256').update(winnerBytes).digest('hex') !== winner.pdfChecksum) {
      throw new ValidationError('Stored invoice PDF failed its integrity check. Contact support.');
    }
    return { invoice, buffer: winnerBytes };
  }

  public static async issueCreditNoteForOrder(
    orderId: string,
    options: {
      refundId?: string;
      refundAmountRupees?: number;
      reason?: string;
      returnedItem?: { variantId: string; quantity: number };
    } = {}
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
    if (parentTotalPaise <= 0) {
      throw new ValidationError('Cannot issue a credit note for an invoice with no refundable total.');
    }
    if (
      options.refundAmountRupees !== undefined &&
      (!Number.isFinite(options.refundAmountRupees) || options.refundAmountRupees <= 0)
    ) {
      throw new ValidationError('Credit note amount must be a positive number.');
    }
    const requestedPaise = options.refundAmountRupees === undefined
      ? parentTotalPaise
      : Math.round(options.refundAmountRupees * 100);
    if (requestedPaise > parentTotalPaise) {
      throw new ValidationError('Credit note amount cannot exceed the original Tax Invoice total.');
    }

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

    try {
      const scalePaise = (amount: number, ratio: number) => Math.round((amount || 0) * ratio);
      let cnLineItems: IInvoiceLineItem[];
      let shippingTotalPaise: number;
      let subtotalPaise: number;
      let discountPaise: number;

      if (options.returnedItem) {
        const quantity = Number(options.returnedItem.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new ValidationError('Returned item quantity must be a positive whole number.');
        }
        const parentItem = (parent.lineItems || []).find((item) => item.variantId === options.returnedItem?.variantId);
        if (!parentItem || quantity > parentItem.quantity) {
          throw new ValidationError('Returned item does not match the original invoice quantity.');
        }

        const quantityRatio = quantity / parentItem.quantity;
        const expectedLineTotal = parentItem.lineTotalPaise * quantityRatio;
        const creditedLineRatio = expectedLineTotal > 0
          ? quantityRatio * Math.min(1, requestedPaise / expectedLineTotal)
          : 0;
        const scaleLine = (value: number) => scalePaise(value, creditedLineRatio);
        const taxableValuePaise = scaleLine(parentItem.taxableValuePaise);
        const cgstPaise = scaleLine(parentItem.cgstPaise);
        const sgstPaise = scaleLine(parentItem.sgstPaise);
        const igstPaise = scaleLine(parentItem.igstPaise);
        const lineTotalPaise = taxableValuePaise + cgstPaise + sgstPaise + igstPaise;
        cnLineItems = [{
          ...parentItem,
          quantity,
          discountPaise: scaleLine(parentItem.discountPaise),
          taxableValuePaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          lineTotalPaise,
        }];
        shippingTotalPaise = Math.max(0, requestedPaise - lineTotalPaise);
        subtotalPaise = Math.round(parentItem.unitPricePaise * quantity);
        discountPaise = scalePaise(parentItem.discountPaise, quantityRatio);
      } else {
        const ratio = requestedPaise / parentTotalPaise;
        cnLineItems = (parent.lineItems || []).map((item) => {
          const taxableValuePaise = scalePaise(item.taxableValuePaise, ratio);
          const cgstPaise = scalePaise(item.cgstPaise, ratio);
          const sgstPaise = scalePaise(item.sgstPaise, ratio);
          const igstPaise = scalePaise(item.igstPaise, ratio);
          return {
            ...item,
            unitPricePaise: scalePaise(item.unitPricePaise, ratio),
            discountPaise: scalePaise(item.discountPaise, ratio),
            taxableValuePaise,
            cgstPaise,
            sgstPaise,
            igstPaise,
            lineTotalPaise: taxableValuePaise + cgstPaise + sgstPaise + igstPaise,
          };
        });
        shippingTotalPaise = scalePaise(parent.summary?.shippingTotalPaise || 0, ratio);
        subtotalPaise = scalePaise(parent.summary?.subtotalPaise || 0, ratio);
        discountPaise = scalePaise(parent.summary?.discountPaise || 0, ratio);
      }

      const totalTaxablePaise = cnLineItems.reduce((sum, item) => sum + item.taxableValuePaise, 0);
      const totalCgstPaise = cnLineItems.reduce((sum, item) => sum + item.cgstPaise, 0);
      const totalSgstPaise = cnLineItems.reduce((sum, item) => sum + item.sgstPaise, 0);
      const totalIgstPaise = cnLineItems.reduce((sum, item) => sum + item.igstPaise, 0);
      const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
      const { convertPaiseToIndianWords } = await import('./invoice-calculation.service');
      const cnSummary = {
        subtotalPaise,
        discountPaise,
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

      const creditNote = cn.toObject() as unknown as IInvoiceDocument;
      try {
        await AuditLogService.getInstance()?.recordCritical({
          actorId: 'ADMIN',
          actorRole: 'ADMIN',
          action: 'CREDIT_NOTE_ISSUED',
          resourceType: 'Invoice',
          resourceId: creditNote.invoiceNumber,
          description: `Issued Credit Note ${creditNote.invoiceNumber} for refund ${refundKey}`,
          after: { orderId, refundId: refundKey, amountPaise: requestedPaise },
        });
      } catch (auditError: any) {
        console.error('[InvoiceAudit] Failed to record credit note issuance:', auditError?.message);
      }
      return creditNote;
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
