/**
 * @file invoice.controller.ts
 * @layer Presentation › Controllers
 */

import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { InvoiceService } from '../../application/services/invoice.service';
import { RoleRepository } from '../../../roles/infrastructure/repositories/role.repository';
import { AuditLogService } from '../../../audit-logs/application/services/audit-log.service';
import { ValidationError } from '@core/domain/errors/validation.error';

const roleRepo = new RoleRepository();

const documentTypeSchema = z.enum(['TAX_INVOICE', 'CREDIT_NOTE']).default('TAX_INVOICE');

async function isAuthorizedAdmin(user: any): Promise<boolean> {
  if (!user || !user.role) return false;
  const roleStr = String(user.role).toUpperCase();
  if (roleStr === 'ADMIN' || roleStr === 'SUPER_ADMIN') return true;
  try {
    const role = await roleRepo.findById(user.role);
    if (
      role &&
      (role.name.toUpperCase() === 'ADMIN' ||
        role.name.toUpperCase() === 'SUPER_ADMIN' ||
        role.hasPermission('*') ||
        role.hasPermission('manage_orders') ||
        role.hasPermission('view_orders'))
    ) {
      return true;
    }
  } catch {}
  return false;
}

function setSensitiveHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export class InvoiceController {
  public async getInvoiceByOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
    setSensitiveHeaders(res);
    try {
      const { orderId } = req.params;
      if (!orderId || orderId.includes('..') || orderId.includes('/') || orderId.includes('\\')) {
        throw new ValidationError('Invalid order identifier');
      }

      const typeParse = documentTypeSchema.safeParse(req.query.type || 'TAX_INVOICE');
      if (!typeParse.success) {
        throw new ValidationError('Invalid invoice document type');
      }

      const isAdmin = await isAuthorizedAdmin(req.user);
      const userId = (req.user as any)?.id || (req.user as any)?.sub;

      const invoice =
        typeParse.data === 'CREDIT_NOTE'
          ? await InvoiceService.getExistingInvoice(orderId, { userId, isAdmin }, 'CREDIT_NOTE')
          : await InvoiceService.getOrIssueInvoiceForOrder(orderId, { userId, isAdmin });

      res.status(200).json({ success: true, data: invoice });
    } catch (err) {
      next(err);
    }
  }

  public async downloadInvoicePdf(req: Request, res: Response, next: NextFunction): Promise<void> {
    setSensitiveHeaders(res);
    try {
      const { orderId } = req.params;
      if (!orderId || orderId.includes('..') || orderId.includes('/') || orderId.includes('\\')) {
        throw new ValidationError('Invalid order identifier');
      }

      const typeParse = documentTypeSchema.safeParse(req.query.type || 'TAX_INVOICE');
      if (!typeParse.success) {
        throw new ValidationError('Invalid invoice document type');
      }

      const isAdmin = await isAuthorizedAdmin(req.user);
      const userId = (req.user as any)?.id || (req.user as any)?.sub;

      const { invoice, buffer } = await InvoiceService.getPdfForOrder(
        orderId,
        { userId, isAdmin },
        typeParse.data
      );

      try {
        await AuditLogService.getInstance()?.record(
          {
            actorId: userId || 'USER',
            actorRole: isAdmin ? 'ADMIN' : 'CUSTOMER',
            action: 'INVOICE_PDF_DOWNLOADED',
            resourceType: 'Invoice',
            resourceId: invoice.invoiceNumber,
            description: `Downloaded ${invoice.documentType} ${invoice.invoiceNumber} for order ${invoice.orderNumber}`,
            metadata: {
              orderId: invoice.orderId,
              documentType: invoice.documentType,
            },
          },
          req
        );
      } catch {}

      const safeFilename = `${invoice.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Length', String(buffer.length));
      res.status(200).send(buffer);
    } catch (err) {
      next(err);
    }
  }
}
