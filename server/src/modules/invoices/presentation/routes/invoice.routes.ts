/**
 * @file invoice.routes.ts
 * @layer Presentation › Routes
 */

import { Router } from 'express';
import { InvoiceController } from '../controllers/invoice.controller';
import { requireAuth } from '../../../../presentation/http/middleware/require-auth.middleware';
import { invoiceLimiter } from '../../../../presentation/http/middleware/rate-limiter.middleware';

const router = Router();
const controller = new InvoiceController();

router.use(requireAuth);

router.get('/order/:orderId', invoiceLimiter, controller.getInvoiceByOrder.bind(controller));
router.get('/order/:orderId/pdf', invoiceLimiter, controller.downloadInvoicePdf.bind(controller));

export { router as invoiceRouter };
