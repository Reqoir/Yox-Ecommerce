/**
 * @file quote-checkout.use-case.ts
 * @layer Application
 *
 * Returns the exact amount the customer will be charged, using the same
 * authoritative pricing engine and item sourcing as order placement
 * (direct-buy item, otherwise the user's server cart and its coupon).
 * Nothing is reserved or persisted.
 */

import { IUseCase } from '../../../../core/application/use-cases/base.use-case.interface';
import { ValidationError } from '../../../../core/domain/errors/validation.error';
import { ICartRepository } from '../../../cart/domain/repositories/cart.repository.interface';
import { CheckoutPricingService } from '../../../orders/application/services/checkout-pricing.service';

export interface CheckoutQuoteInput {
  userId: string;
  directBuyItem?: { variantId?: string; quantity?: unknown } | null;
  couponId?: string | null;
}

export interface CheckoutQuoteItemDTO {
  variantId: string;
  productId: string;
  productName: string;
  size?: string | null;
  color?: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
  total: number;
  taxRatePercent?: number | null;
}

export interface CheckoutQuoteDTO {
  items: CheckoutQuoteItemDTO[];
  totalItems: number;
  subtotal: number;
  discount: number;
  shippingCharge: number;
  tax: number;
  includedTaxAmount: number;
  taxRatePercent: number;
  totalAmount: number;
  couponId: string | null;
  isTaxInclusive: boolean;
  codEnabled: boolean;
  codMaxLimit: number;
}

export class QuoteCheckoutUseCase implements IUseCase<CheckoutQuoteInput, CheckoutQuoteDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly pricingService: CheckoutPricingService = new CheckoutPricingService()
  ) {}

  async execute(input: CheckoutQuoteInput): Promise<CheckoutQuoteDTO> {
    let items: { variantId: string; quantity: unknown }[];
    let couponId: string | null = input.couponId || null;

    if (input.directBuyItem?.variantId) {
      items = [{ variantId: String(input.directBuyItem.variantId), quantity: input.directBuyItem.quantity }];
    } else {
      const cart = await this.cartRepo.findByUserId(input.userId);
      if (!cart || cart.items.length === 0) {
        throw new ValidationError('Your shopping cart is empty');
      }
      items = cart.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity }));
      if (!couponId && cart.couponId) couponId = cart.couponId;
    }

    const pricing = await this.pricingService.calculateCheckoutPricing({
      userId: input.userId,
      items,
      couponId,
    });

    return {
      items: pricing.items.map((i) => ({
        variantId: i.variantId,
        productId: i.productId,
        productName: i.productName,
        size: i.size ?? null,
        color: i.color ?? null,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discount: i.discount,
        subtotal: i.subtotal,
        total: Number(Math.max(0, i.subtotal - i.discount).toFixed(2)),
        taxRatePercent: i.taxRatePercent,
      })),
      totalItems: pricing.items.reduce((sum, i) => sum + i.quantity, 0),
      subtotal: pricing.subtotal,
      discount: pricing.discount,
      shippingCharge: pricing.shippingCharge,
      tax: pricing.tax,
      includedTaxAmount: pricing.includedTaxAmount,
      taxRatePercent: pricing.taxRatePercent,
      totalAmount: pricing.totalAmount,
      couponId: pricing.couponId,
      isTaxInclusive: pricing.storeConfig.isTaxInclusive,
      codEnabled: pricing.storeConfig.codEnabled,
      codMaxLimit: pricing.storeConfig.codMaxLimit,
    };
  }
}
