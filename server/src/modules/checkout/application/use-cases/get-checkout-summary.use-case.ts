/**
 * @file get-checkout-summary.use-case.ts
 * @layer Application
 * 
 * Use case to compute and retrieve the current checkout summary based on a user's cart.
 */

import { IUseCase } from '../../../../core/application/use-cases/base.use-case.interface';
import { ICartRepository } from '../../../cart/domain/repositories/cart.repository.interface';
import { IProductVariantRepository } from '../../../products/domain/repositories/product-variant.repository.interface';
import { IProductRepository } from '../../../products/domain/repositories/product.repository.interface';
import { IOfferRepository } from '../../../offers/domain/repositories/offer.repository.interface';
import { CheckoutSummaryResponseDTO } from '../dtos/checkout.dto';
import { CartItemResponseDTO } from '../../../cart/application/dtos/cart.dto';
import {
  computeAuthoritativeTotalsPaise,
  allocateLineDiscountsPaise,
  loadActiveOffersSafe,
  loadStoreCheckoutConfig,
  resolveAutomaticOfferDiscount,
  type StoreCheckoutConfig,
} from '../../../orders/application/services/checkout-pricing.service';
import {
  toPaise,
} from '../../../orders/application/services/shipping-pricing.service';

export class GetCheckoutSummaryUseCase implements IUseCase<string, CheckoutSummaryResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo?: IProductVariantRepository,
    private readonly productRepo?: IProductRepository,
    private readonly offerRepo?: IOfferRepository,
    private readonly getStoreConfig?: () => Promise<Partial<StoreCheckoutConfig>>
  ) { }

  async execute(userId: string): Promise<CheckoutSummaryResponseDTO> {
    const cart = await this.cartRepo.findByUserId(userId);

    if (!cart || cart.items.length === 0) {
      throw new Error('Cannot generate checkout summary for an empty cart');
    }

    const enrichedItems: CartItemResponseDTO[] = [];
    const activeOffers = this.variantRepo && this.productRepo ? await loadActiveOffersSafe(this.offerRepo) : [];
    const automaticDiscountsPaise: number[] = [];
    for (const item of cart.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new Error('Cart item quantity must be a positive integer');
      }

      let productId: string | undefined;
      let name: string | undefined;
      let slug: string | undefined;
      let image: string | undefined;
      let color: string | undefined;
      let size: string | undefined;
      let stock: number | undefined;
      let comparePrice: number | null | undefined;
      let taxRatePercent: number | null = null;
      let automaticDiscountPaise = 0;
      // SEC-CRIT-002: Prefer live database variant price whenever variantRepo is available
      let authoritativePrice = item.price;

      if (this.variantRepo) {
        try {
          const variant = await this.variantRepo.findById(item.variantId);
          if (variant) {
            productId = variant.productId;
            color = variant.color || undefined;
            size = variant.size || undefined;
            stock = variant.stock;
            comparePrice = variant.comparePrice || null;
            image = variant.images?.[0];
            if (Number.isFinite(variant.price) && variant.price >= 0) {
              authoritativePrice = Number(variant.price.toFixed(2));
            }

            if (this.productRepo && variant.productId) {
              const product = await this.productRepo.findById(variant.productId);
              if (product) {
                name = product.name;
                slug = product.slug;
                if (!image && product.thumbnail) {
                  image = product.thumbnail;
                }
                taxRatePercent = typeof product.taxRatePercent === 'number' ? product.taxRatePercent : null;
                const auto = resolveAutomaticOfferDiscount(
                  authoritativePrice,
                  { productId: variant.productId, categoryId: product.categoryId, brandId: product.brandId },
                  activeOffers
                );
                const lineGross = Number((authoritativePrice * item.quantity).toFixed(2));
                automaticDiscountPaise = toPaise(Math.min(lineGross, auto.unitDiscount * item.quantity));
              }
            }
          }
        } catch {
          // Fallback if lookup fails
        }
      }

      const lineSubtotal = Number((authoritativePrice * item.quantity).toFixed(2));
      automaticDiscountPaise = Math.min(toPaise(lineSubtotal), automaticDiscountPaise);
      automaticDiscountsPaise.push(automaticDiscountPaise);
      enrichedItems.push({
        variantId: item.variantId,
        productId,
        name: name || `Product Variant (${item.variantId})`,
        slug,
        image: image || '/images/default-product.png',
        color: color || 'Default',
        size: size || 'Standard',
        stock: stock !== undefined ? stock : 99,
        price: authoritativePrice,
        comparePrice,
        quantity: item.quantity,
        subtotal: lineSubtotal,
        taxRatePercent,
      });
    }

    const itemSubtotalsPaise = enrichedItems.map((item) => toPaise(item.subtotal));
    const subtotalPaise = itemSubtotalsPaise.reduce((sum, value) => sum + value, 0);
    const lineEligibleAfterAutomaticDiscount = itemSubtotalsPaise.map((subtotal, index) =>
      Math.max(0, subtotal - (automaticDiscountsPaise[index] || 0))
    );
    const automaticDiscountTotalPaise = automaticDiscountsPaise.reduce((sum, value) => sum + value, 0);
    const couponDiscountPaise = Math.min(
      lineEligibleAfterAutomaticDiscount.reduce((sum, value) => sum + value, 0),
      Math.max(0, toPaise(cart.discountAmount || 0))
    );
    const couponDiscountsPaise = allocateLineDiscountsPaise(lineEligibleAfterAutomaticDiscount, couponDiscountPaise);
    const lineDiscountsPaise = automaticDiscountsPaise.map((amount, index) => amount + (couponDiscountsPaise[index] || 0));
    const discountPaise = Math.min(subtotalPaise, automaticDiscountTotalPaise + couponDiscountPaise);

    const storeConfig = await loadStoreCheckoutConfig(this.getStoreConfig);
    const totals = computeAuthoritativeTotalsPaise({
      subtotalPaise,
      discountPaise,
      storeConfig,
      taxableItems: enrichedItems.map((item, index) => ({
        subtotalPaise: itemSubtotalsPaise[index],
        discountPaise: lineDiscountsPaise[index],
        taxRatePercent: item.taxRatePercent,
      })),
    });

    return {
      cartId: cart.id,
      items: enrichedItems,
      totalItems: cart.totalItems,
      subtotal: totals.subtotal,
      discountAmount: totals.discount,
      shippingAmount: totals.shippingResult.shippingCharge,
      taxAmount: totals.tax,
      includedTaxAmount: totals.includedTaxAmount,
      taxRatePercent: totals.taxRatePercent,
      isTaxInclusive: totals.isTaxInclusive,
      total: totals.totalAmount,
    };
  }
}
