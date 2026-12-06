/**
 * @file checkout.routes.ts
 * @layer Presentation
 * 
 * Express routes for the Checkout module.
 */

import { Router } from 'express';
import { CheckoutController } from '../controllers/checkout.controller';
import { GetCheckoutSummaryUseCase } from '../../application/use-cases/get-checkout-summary.use-case';
import { QuoteCheckoutUseCase } from '../../application/use-cases/quote-checkout.use-case';
import { CheckoutPricingService } from '../../../orders/application/services/checkout-pricing.service';
import { CartRepository } from '../../../cart/infrastructure/repositories/cart.repository';
import { ProductVariantRepository } from '../../../products/infrastructure/repositories/product-variant.repository';
import { ProductRepository } from '../../../products/infrastructure/repositories/product.repository';
import { requireAuth } from '../../../../presentation/http/middleware/require-auth.middleware';

export const checkoutRouter = Router();

// --- Dependency Injection ---
const cartRepository = new CartRepository();
const variantRepository = new ProductVariantRepository();
const productRepository = new ProductRepository();
const getCheckoutSummaryUseCase = new GetCheckoutSummaryUseCase(cartRepository, variantRepository, productRepository);
const quoteCheckoutUseCase = new QuoteCheckoutUseCase(
  cartRepository,
  new CheckoutPricingService({ variantRepo: variantRepository })
);
const checkoutController = new CheckoutController(getCheckoutSummaryUseCase, quoteCheckoutUseCase);

// --- Routes ---
// All checkout routes require authentication
checkoutRouter.use(requireAuth);

checkoutRouter.get('/summary', checkoutController.getSummary);
checkoutRouter.post('/quote', checkoutController.quote);
