/**
 * @file invoice-pdf.service.ts
 * @layer Application › Services
 * @description Pure-Node A4 Tax Invoice & Credit Note PDF generator using PDFKit.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { IInvoiceDocument } from '../../infrastructure/models/invoice.model';

export interface GeneratedInvoicePdf {
  buffer: Buffer;
  checksumSha256: string;
}

const FONT_REGULAR_NAME = 'YoxSans';
const FONT_BOLD_NAME = 'Helvetica-Bold';

function resolveAssetPath(candidates: string[]): string | null {
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        return p;
      }
    } catch {
      // Ignore inaccessible candidate path
    }
  }
  return null;
}

function getLogoPath(): string | null {
  return resolveAssetPath([
    path.resolve(process.cwd(), '../client/public/yox.fav.jpg'),
    path.resolve(process.cwd(), 'client/public/yox.fav.jpg'),
    path.resolve(__dirname, '../../../../../../client/public/yox.fav.jpg'),
    path.resolve(process.cwd(), 'assets/invoices/yox.fav.jpg'),
    path.resolve(process.cwd(), 'server/assets/invoices/yox.fav.jpg'),
    path.resolve(__dirname, '../../../../assets/invoices/yox.fav.jpg'),
  ]);
}

function getUnicodeFontPath(): string | null {
  return resolveAssetPath([
    path.resolve(process.cwd(), 'assets/fonts/Geist-Regular.ttf'),
    path.resolve(process.cwd(), 'server/assets/fonts/Geist-Regular.ttf'),
    path.resolve(__dirname, '../../../../assets/fonts/Geist-Regular.ttf'),
    path.resolve(process.cwd(), '../client/node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf'),
    path.resolve(process.cwd(), 'client/node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf'),
  ]);
}

function formatInrAmount(paise: number, hasRupeeGlyph: boolean): string {
  const num = (Math.round(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return hasRupeeGlyph ? `₹${num}` : `Rs. ${num}`;
}

function formatBareAmount(paise: number): string {
  return (Math.round(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function normalizeAddr(str: string | null | undefined): string {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export class InvoicePdfService {
  public static async generatePdfBuffer(invoice: IInvoiceDocument | any): Promise<GeneratedInvoicePdf> {
    const margin = 36;
    const doc = new PDFDocument({
      size: 'A4',
      margin,
      bufferPages: true,
      info: {
        Title: `${invoice.documentType === 'CREDIT_NOTE' ? 'Credit Note' : 'Tax Invoice'} ${invoice.invoiceNumber}`,
        Author: invoice.sellerSnapshot?.legalName || invoice.sellerSnapshot?.storeName || 'YOX Ecommerce',
        Subject: `Order ${invoice.orderNumber}`,
      },
    });

    const unicodeFontPath = getUnicodeFontPath();
    let hasRupeeGlyph = false;
    if (unicodeFontPath) {
      try {
        doc.registerFont(FONT_REGULAR_NAME, unicodeFontPath);
        hasRupeeGlyph = true;
      } catch {
        hasRupeeGlyph = false;
      }
    }

    const useRegularFont = (size: number, color = '#1e293b') => {
      doc.font(hasRupeeGlyph ? FONT_REGULAR_NAME : 'Helvetica').fontSize(size).fillColor(color);
    };

    const useBoldLabelFont = (size: number, color = '#0f172a') => {
      doc.font(FONT_BOLD_NAME).fontSize(size).fillColor(color);
    };

    const drawBoldCurrencyText = (
      text: string,
      x: number,
      yPos: number,
      opts: PDFKit.Mixins.TextOptions,
      size: number,
      color = '#0f172a'
    ) => {
      if (hasRupeeGlyph) {
        doc
          .font(FONT_REGULAR_NAME)
          .fontSize(size)
          .fillColor(color)
          .strokeColor(color)
          .lineWidth(0.32)
          .text(text, x, yPos, { ...opts, fill: true, stroke: true });
      } else {
        doc.font(FONT_BOLD_NAME).fontSize(size).fillColor(color).text(text, x, yPos, opts);
      }
    };

    const chunks: Buffer[] = [];
    const bufferPromise = new Promise<Buffer>((resolve, reject) => {
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const contentW = pageW - margin * 2;
    const maxContentY = pageH - margin - 18;
    const isIntra = invoice.placeOfSupply?.supplyType === 'INTRA_STATE';
    const isCreditNote = invoice.documentType === 'CREDIT_NOTE';

    const issuedDate = new Date(invoice.issuedAt || Date.now()).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    // ── 1. Header (Logo + Seller Snapshot + Document Metadata) ──────────────
    let y = margin;
    const logoPath = getLogoPath();
    const logoSize = 46;
    let sellerX = margin;

    if (logoPath) {
      try {
        doc.image(logoPath, margin, y, { fit: [logoSize, logoSize] });
        sellerX = margin + logoSize + 12;
      } catch {
        sellerX = margin;
      }
    }

    const sellerW = 260;
    const sellerName = String(invoice.sellerSnapshot?.legalName || invoice.sellerSnapshot?.storeName || 'YOX').trim();
    const storeName = String(invoice.sellerSnapshot?.storeName || '').trim();

    useBoldLabelFont(11, '#0f172a');
    doc.text(sellerName, sellerX, y, { width: sellerW });
    let sellerY = doc.y + 1.5;

    if (storeName && storeName.toLowerCase() !== sellerName.toLowerCase()) {
      useRegularFont(8, '#475569');
      doc.text(storeName, sellerX, sellerY, { width: sellerW });
      sellerY = doc.y + 1.5;
    }

    if (invoice.sellerSnapshot?.address) {
      useRegularFont(8, '#475569');
      doc.text(String(invoice.sellerSnapshot.address), sellerX, sellerY, { width: sellerW, lineGap: 1 });
      sellerY = doc.y + 2;
    }

    const taxMetaParts: string[] = [];
    if (invoice.sellerSnapshot?.gstin) taxMetaParts.push(`GSTIN: ${invoice.sellerSnapshot.gstin}`);
    if (invoice.sellerSnapshot?.pan) taxMetaParts.push(`PAN: ${invoice.sellerSnapshot.pan}`);
    if (taxMetaParts.length > 0) {
      useBoldLabelFont(8, '#0f172a');
      doc.text(taxMetaParts.join('   |   '), sellerX, sellerY, { width: sellerW });
      sellerY = doc.y + 1.5;
    }

    const contactParts: string[] = [];
    if (invoice.sellerSnapshot?.supportEmail) contactParts.push(String(invoice.sellerSnapshot.supportEmail));
    if (invoice.sellerSnapshot?.supportPhone) contactParts.push(String(invoice.sellerSnapshot.supportPhone));
    if (contactParts.length > 0) {
      useRegularFont(7.8, '#64748b');
      doc.text(contactParts.join('  •  '), sellerX, sellerY, { width: sellerW });
      sellerY = doc.y + 2;
    }

    const logoBottom = logoPath ? y + logoSize : y;
    sellerY = Math.max(sellerY, logoBottom);

    // Right Header: Title & Invoice Metadata
    const metaW = 190;
    const metaX = pageW - margin - metaW;

    useBoldLabelFont(15, '#0f172a');
    doc.text(isCreditNote ? 'CREDIT NOTE' : 'TAX INVOICE', metaX, y, { width: metaW, align: 'right' });

    useRegularFont(8, '#64748b');
    doc.text('Original for Recipient', metaX, y + 18, { width: metaW, align: 'right' });

    let metaY = y + 34;
    const metaRows: Array<[string, string, boolean?]> = [
      ['Invoice No:', String(invoice.invoiceNumber || ''), true],
      ['Invoice Date:', issuedDate, true],
      ['Order No:', String(invoice.orderNumber || ''), false],
    ];
    if (invoice.parentInvoiceNumber) {
      metaRows.push(['Ref Invoice:', String(invoice.parentInvoiceNumber), false]);
    }

    for (const [label, val, prominent] of metaRows) {
      useRegularFont(8, '#64748b');
      doc.text(label, metaX, metaY, { width: 72, align: 'left' });
      if (prominent) {
        useBoldLabelFont(8.5, '#0f172a');
      } else {
        useRegularFont(8.2, '#334155');
      }
      doc.text(val, metaX + 72, metaY, { width: metaW - 72, align: 'right' });
      metaY += 12;
    }

    y = Math.max(sellerY, metaY) + 10;
    doc.moveTo(margin, y).lineTo(pageW - margin, y).lineWidth(1.25).stroke('#0f172a');
    y += 12;

    // ── 2. Bill To / Ship To & Place of Supply / Payment ────────────────────
    const boxGap = 12;
    const boxW = (contentW - boxGap) / 2;
    const padX = 10;
    const padY = 8;
    const innerW = boxW - padX * 2;
    const boxTop = y;

    const ship = invoice.shippingSnapshot || {};
    const buyer = invoice.buyerSnapshot || {};
    const customerName = String(ship.fullName || buyer.fullName || 'Customer').trim();
    const cityStatePin = [ship.city, ship.state].filter(Boolean).join(', ') + (ship.postalCode ? ` - ${ship.postalCode}` : '');
    const shipAddrParts = [
      ship.streetAddress,
      ship.addressLine2,
      ship.landmark ? `Landmark: ${ship.landmark}` : null,
      cityStatePin.trim() || null,
      ship.country || 'India',
    ].filter(Boolean) as string[];
    const formattedShipAddr = shipAddrParts.join('\n');

    const billingAddrRaw = String(buyer.billingAddress || '').trim();
    const showSeparateBilling =
      Boolean(billingAddrRaw) &&
      normalizeAddr(billingAddrRaw) !== normalizeAddr(shipAddrParts.join(' ')) &&
      !normalizeAddr(formattedShipAddr).includes(normalizeAddr(billingAddrRaw));

    const phoneStr = String(ship.phone || buyer.phone || '').trim();

    // Measure left box height
    let leftMeasureH = padY + 12 + 13; // section title + customer name
    useRegularFont(8, '#334155');
    leftMeasureH += doc.heightOfString(formattedShipAddr, { width: innerW, lineGap: 1.2 }) + 4;
    if (showSeparateBilling) {
      leftMeasureH += doc.heightOfString(`Billing: ${billingAddrRaw}`, { width: innerW, lineGap: 1.2 }) + 4;
    }
    if (phoneStr) leftMeasureH += 12;
    if (buyer.customerGstin) leftMeasureH += 12;
    leftMeasureH += padY;

    // Measure right box height
    const posLabel = `${invoice.placeOfSupply?.state || 'N/A'}${invoice.placeOfSupply?.stateCode ? ` (${invoice.placeOfSupply.stateCode})` : ''}`;
    const supplyLabel = isIntra ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)';
    const paymentRows: Array<[string, string]> = [
      ['Place of Supply', posLabel],
      ['Supply Type', supplyLabel],
      ['Tax Mode', invoice.isTaxInclusive ? 'Tax-Inclusive' : 'Tax-Exclusive'],
      ['Payment Method', String(invoice.paymentSnapshot?.paymentMethod || 'N/A')],
      ['Payment Status', String(invoice.paymentSnapshot?.paymentStatus || 'N/A')],
    ];
    if (invoice.paymentSnapshot?.transactionId) {
      paymentRows.push(['Transaction ID', String(invoice.paymentSnapshot.transactionId)]);
    }
    const rightMeasureH = padY + 14 + paymentRows.length * 13 + padY;

    const infoBoxH = Math.max(leftMeasureH, rightMeasureH);

    // Draw Left Box
    doc.rect(margin, boxTop, boxW, infoBoxH).fillAndStroke('#f8fafc', '#e2e8f0');
    let ly = boxTop + padY;
    useBoldLabelFont(7.5, '#64748b');
    doc.text(showSeparateBilling ? 'BILL TO & SHIP TO' : 'BILL TO / SHIP TO', margin + padX, ly, { width: innerW });
    ly += 12;
    useBoldLabelFont(9, '#0f172a');
    doc.text(customerName, margin + padX, ly, { width: innerW });
    ly = doc.y + 2;

    if (showSeparateBilling) {
      useRegularFont(7.8, '#475569');
      doc.text(`Billing: ${billingAddrRaw}`, margin + padX, ly, { width: innerW, lineGap: 1.2 });
      ly = doc.y + 3;
      useBoldLabelFont(7.2, '#64748b');
      doc.text('Shipping Address:', margin + padX, ly, { width: innerW });
      ly = doc.y + 1;
    }

    useRegularFont(8, '#334155');
    doc.text(formattedShipAddr, margin + padX, ly, { width: innerW, lineGap: 1.2 });
    ly = doc.y + 3;

    if (phoneStr) {
      useRegularFont(8, '#334155');
      doc.text(`Phone: ${phoneStr}`, margin + padX, ly, { width: innerW });
      ly = doc.y + 1.5;
    }
    if (buyer.customerGstin) {
      useBoldLabelFont(7.8, '#0f172a');
      doc.text(`Customer GSTIN: ${buyer.customerGstin}`, margin + padX, ly, { width: innerW });
    }

    // Draw Right Box
    const rightX = margin + boxW + boxGap;
    doc.rect(rightX, boxTop, boxW, infoBoxH).fillAndStroke('#f8fafc', '#e2e8f0');
    let ry = boxTop + padY;
    useBoldLabelFont(7.5, '#64748b');
    doc.text('PLACE OF SUPPLY & PAYMENT', rightX + padX, ry, { width: innerW });
    ry += 14;

    for (const [k, v] of paymentRows) {
      useRegularFont(8, '#64748b');
      doc.text(k, rightX + padX, ry, { width: 88, align: 'left' });
      useBoldLabelFont(8, '#0f172a');
      doc.text(v, rightX + padX + 88, ry, { width: innerW - 88, align: 'right' });
      ry += 13;
    }

    y = boxTop + infoBoxH + 14;

    // ── 3. Product Line Items Table (exact sum = 523 pt <= contentW 523.28) ──
    const cols = isIntra
      ? [
          { key: 'sr', label: '#', w: 18, align: 'center' as const },
          { key: 'desc', label: 'Product Description & SKU', w: 140, align: 'left' as const },
          { key: 'hsn', label: 'HSN/SAC', w: 42, align: 'center' as const },
          { key: 'qty', label: 'Qty', w: 22, align: 'center' as const },
          { key: 'rate', label: 'Unit', w: 48, align: 'right' as const },
          { key: 'disc', label: 'Disc', w: 42, align: 'right' as const },
          { key: 'taxable', label: 'Taxable', w: 53, align: 'right' as const },
          { key: 'gst', label: 'GST%', w: 28, align: 'center' as const },
          { key: 'cgst', label: 'CGST', w: 40, align: 'right' as const },
          { key: 'sgst', label: 'SGST', w: 40, align: 'right' as const },
          { key: 'total', label: 'Total', w: 50, align: 'right' as const },
        ]
      : [
          { key: 'sr', label: '#', w: 18, align: 'center' as const },
          { key: 'desc', label: 'Product Description & SKU', w: 160, align: 'left' as const },
          { key: 'hsn', label: 'HSN/SAC', w: 44, align: 'center' as const },
          { key: 'qty', label: 'Qty', w: 24, align: 'center' as const },
          { key: 'rate', label: 'Unit', w: 50, align: 'right' as const },
          { key: 'disc', label: 'Disc', w: 44, align: 'right' as const },
          { key: 'taxable', label: 'Taxable', w: 57, align: 'right' as const },
          { key: 'gst', label: 'GST%', w: 30, align: 'center' as const },
          { key: 'igst', label: 'IGST', w: 44, align: 'right' as const },
          { key: 'total', label: 'Total', w: 52, align: 'right' as const },
        ];

    const tableW = cols.reduce((acc, c) => acc + c.w, 0);

    const drawTableHeader = (topY: number) => {
      doc.rect(margin, topY, tableW, 20).fill('#f1f5f9');
      doc.moveTo(margin, topY).lineTo(margin + tableW, topY).lineWidth(0.75).stroke('#cbd5e1');
      doc.moveTo(margin, topY + 20).lineTo(margin + tableW, topY + 20).lineWidth(0.75).stroke('#94a3b8');

      let cx = margin;
      useBoldLabelFont(7.2, '#0f172a');
      for (const c of cols) {
        doc.text(c.label, cx + 2, topY + 6, { width: c.w - 4, align: c.align });
        cx += c.w;
      }
      return topY + 23;
    };

    y = drawTableHeader(y);

    const items = invoice.lineItems || [];
    const descCol = cols.find((c) => c.key === 'desc')!;

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const metaLine = `SKU: ${item.sku}${item.size ? ` | Size: ${item.size}` : ''}${item.color ? ` | ${item.color}` : ''}`;
      const descText = `${item.productName}\n${metaLine}`;

      useRegularFont(7.4, '#0f172a');
      const textH = doc.heightOfString(descText, { width: descCol.w - 4, lineGap: 1 });
      const rowH = Math.max(22, textH + 8);

      if (y + rowH > maxContentY - 12) {
        doc.addPage();
        y = drawTableHeader(margin);
      }

      if (idx % 2 === 1) {
        doc.rect(margin, y - 2, tableW, rowH + 2).fill('#fafafa');
      }

      let cx = margin;
      for (const c of cols) {
        let val = '';
        switch (c.key) {
          case 'sr':
            val = String(item.srNo ?? idx + 1);
            break;
          case 'desc':
            val = descText;
            break;
          case 'hsn':
            val = String(item.hsnCode || '').trim() || 'N/A';
            break;
          case 'qty':
            val = String(item.quantity ?? 1);
            break;
          case 'rate':
            val = formatBareAmount(item.unitPricePaise || 0);
            break;
          case 'disc':
            val = (item.discountPaise || 0) > 0 ? `-${formatBareAmount(item.discountPaise)}` : '-';
            break;
          case 'taxable':
            val = formatBareAmount(item.taxableValuePaise || 0);
            break;
          case 'gst':
            val = `${item.gstRatePercent ?? 0}%`;
            break;
          case 'cgst':
            val = formatBareAmount(item.cgstPaise || 0);
            break;
          case 'sgst':
            val = formatBareAmount(item.sgstPaise || 0);
            break;
          case 'igst':
            val = formatBareAmount(item.igstPaise || 0);
            break;
          case 'total':
            val = formatBareAmount(item.lineTotalPaise || 0);
            break;
        }

        if (c.key === 'total') {
          useBoldLabelFont(7.4, '#0f172a');
        } else {
          useRegularFont(7.3, c.key === 'hsn' && val === 'N/A' ? '#64748b' : '#1e293b');
        }
        doc.text(val, cx + 2, y + 2, { width: c.w - 4, align: c.align, lineGap: 1 });
        cx += c.w;
      }

      y += rowH;
      doc.moveTo(margin, y).lineTo(margin + tableW, y).lineWidth(0.4).stroke('#e2e8f0');
      y += 3;
    }

    // ── 4. Financial Summary + Amount in Words + Footer ─────────────────────
    const s = invoice.summary || {};
    const summaryRows: Array<[string, string, boolean?]> = [
      ['Subtotal', formatInrAmount(s.subtotalPaise || 0, hasRupeeGlyph)],
      ['Discount', (s.discountPaise || 0) > 0 ? `-${formatInrAmount(s.discountPaise, hasRupeeGlyph)}` : formatInrAmount(0, hasRupeeGlyph)],
      ['Taxable Value', formatInrAmount(s.totalTaxablePaise || 0, hasRupeeGlyph)],
    ];
    if (isIntra) {
      summaryRows.push(['CGST', formatInrAmount(s.totalCgstPaise || 0, hasRupeeGlyph)]);
      summaryRows.push(['SGST', formatInrAmount(s.totalSgstPaise || 0, hasRupeeGlyph)]);
    } else {
      summaryRows.push(['IGST', formatInrAmount(s.totalIgstPaise || 0, hasRupeeGlyph)]);
    }
    summaryRows.push([
      'Shipping Charges',
      (s.shippingTotalPaise || 0) > 0 ? formatInrAmount(s.shippingTotalPaise, hasRupeeGlyph) : 'FREE',
    ]);
    if (s.roundingAdjustmentPaise) {
      summaryRows.push(['Rounding Adjustment', formatInrAmount(s.roundingAdjustmentPaise, hasRupeeGlyph)]);
    }
    summaryRows.push([isCreditNote ? 'Credit Note Total' : 'Grand Total', formatInrAmount(s.grandTotalPaise || 0, hasRupeeGlyph), true]);

    const totalsH = (summaryRows.length - 1) * 14 + 28;
    const wordsBoxW = 260;
    const wordsText = String(s.amountInWords || '').trim() || 'Zero Rupees Only';
    useRegularFont(8.5, '#0f172a');
    const wordsBoxH = Math.max(54, doc.heightOfString(wordsText, { width: wordsBoxW - 18 }) + 30);

    const termsText =
      String(invoice.terms || '').trim() ||
      'Computer-generated tax invoice. Subject to seller registered jurisdiction.';
    useRegularFont(7.5, '#475569');
    const termsH = doc.heightOfString(termsText, { width: 320 });
    const footerBlockH = Math.max(46, termsH + 26);

    const neededTailH = Math.max(totalsH, wordsBoxH) + 16 + footerBlockH;
    if (y + neededTailH > maxContentY) {
      doc.addPage();
      y = margin;
    } else {
      y += 10;
    }

    // Left: Amount in Words
    const sumTop = y;
    doc.rect(margin, sumTop, wordsBoxW, wordsBoxH).fillAndStroke('#f8fafc', '#e2e8f0');
    useBoldLabelFont(7.2, '#64748b');
    doc.text('TOTAL AMOUNT IN WORDS', margin + 9, sumTop + 8, { width: wordsBoxW - 18 });
    useRegularFont(8.5, '#0f172a');
    doc.text(wordsText, margin + 9, sumTop + 21, { width: wordsBoxW - 18, lineGap: 1.5 });

    // Right: Totals Table
    const sumRightW = 242;
    const sumRightX = margin + contentW - sumRightW;
    let sy = sumTop;

    for (const [label, val, bold] of summaryRows) {
      if (bold) {
        sy += 3;
        doc.rect(sumRightX - 4, sy - 3, sumRightW + 4, 22).fill('#f1f5f9');
        doc.moveTo(sumRightX - 4, sy - 3).lineTo(margin + contentW, sy - 3).lineWidth(1).stroke('#0f172a');
        useBoldLabelFont(9.5, '#0f172a');
        doc.text(label, sumRightX, sy + 3, { width: 120, align: 'left' });
        drawBoldCurrencyText(val, sumRightX + 120, sy + 2.5, { width: sumRightW - 120, align: 'right' }, 9.5, '#0f172a');
        sy += 24;
      } else {
        useRegularFont(8.2, '#475569');
        doc.text(label, sumRightX, sy, { width: 125, align: 'left' });
        useRegularFont(8.2, label === 'Discount' && val.startsWith('-') ? '#047857' : '#0f172a');
        doc.text(val, sumRightX + 125, sy, { width: sumRightW - 125, align: 'right' });
        sy += 14;
      }
    }

    // ── 5. Footer & Authorized Signatory ────────────────────────────────────
    const footerY = Math.max(sumTop + wordsBoxH, sy) + 14;
    doc.moveTo(margin, footerY).lineTo(margin + contentW, footerY).lineWidth(0.75).stroke('#cbd5e1');

    useBoldLabelFont(7.8, '#0f172a');
    doc.text('Declaration & Terms:', margin, footerY + 8, { width: 320 });
    useRegularFont(7.4, '#475569');
    doc.text(termsText, margin, footerY + 19, { width: 320, lineGap: 1.2 });

    const sigW = 180;
    const sigX = margin + contentW - sigW;
    useBoldLabelFont(8, '#0f172a');
    doc.text(`For ${sellerName}`, sigX, footerY + 8, { width: sigW, align: 'right' });

    doc.moveTo(sigX + 60, footerY + 34).lineTo(margin + contentW, footerY + 34).lineWidth(0.5).stroke('#cbd5e1');
    useRegularFont(7.5, '#475569');
    doc.text(
      String(invoice.sellerSnapshot?.authorizedSignatory || 'Authorized Signatory'),
      sigX,
      footerY + 37,
      { width: sigW, align: 'right' }
    );

    // ── 6. Page Numbering (ONLY when genuinely multi-page; temporarily zero bottom margin so PDFKit never auto-adds blank pages) ──
    const range = doc.bufferedPageRange();
    if (range.count > 1) {
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const prevBottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#94a3b8')
          .text(`Page ${i + 1} of ${range.count}`, margin, pageH - 24, {
            width: contentW,
            align: 'center',
            lineBreak: false,
          });
        doc.page.margins.bottom = prevBottomMargin;
      }
    }

    doc.end();
    const buffer = await bufferPromise;
    if (!buffer || buffer.length < 100 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error('Generated PDF failed integrity verification');
    }

    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    return { buffer, checksumSha256 };
  }
}
