/**
 * @file cart.use-cases.ts
 * @layer Application
 * 
 * Application logic for Cart operations.
 */

import { IUseCase } from '../../../../core/application/use-cases/base.use-case.interface';
import { ICartRepository } from '../../domain/repositories/cart.repository.interface';
import { IProductVariantRepository } from '../../../products/domain/repositories/product-variant.repository.interface';
import { IProductRepository } from '../../../products/domain/repositories/product.repository.interface';
import { IOfferRepository } from '../../../offers/domain/repositories/offer.repository.interface';
import { Cart } from '../../domain/entities/cart.entity';
import { AddCartItemDTO, UpdateCartItemDTO, CartResponseDTO, CartItemResponseDTO } from '../dtos/cart.dto';
import {
  computeAuthoritativeTotalsPaise,
  allocateLineDiscountsPaise,
  loadActiveOffersSafe,
  loadStoreCheckoutConfig,
  resolveAutomaticOfferDiscount,
  type StoreCheckoutConfig,
} from '../../../orders/application/services/checkout-pricing.service';
import {
  fromPaise,
  toPaise,
} from '../../../orders/application/services/shipping-pricing.service';

// --- Mappers ---
async function mapToCartResponseDTO(
  cart: Cart,
  variantRepo?: IProductVariantRepository,
  productRepo?: IProductRepository,
  cartRepo?: ICartRepository,
  offerRepo?: IOfferRepository,
  getStoreConfig?: () => Promise<Partial<StoreCheckoutConfig>>
): Promise<CartResponseDTO> {
  const enrichedItems: CartItemResponseDTO[] = [];
  const orphanVariantIds: string[] = [];
  // Live offers so the cart shows the same price as product pages and checkout
  const activeOffers = variantRepo && productRepo && cart.items.length > 0 ? await loadActiveOffersSafe(offerRepo) : [];

  for (const item of cart.items) {
    let productId: string | undefined;
    let name: string | undefined;
    let slug: string | undefined;
    let image: string | undefined;
    let color: string | undefined;
    let size: string | undefined;
    let stock: number | undefined;
    let comparePrice: number | null | undefined;
    let taxRatePercent: number | null = null;
    // Default to the stored price; replaced by the live catalog/offer price below
    let unitPrice = item.price;

    if (variantRepo) {
      try {
        const variant = await variantRepo.findById(item.variantId);
        if (variant && variant.isActive) {
          productId = variant.productId;
          color = variant.color || undefined;
          size = variant.size || undefined;
          stock = variant.stock;
          comparePrice = variant.comparePrice || null;
          image = variant.images?.[0];

          if (productRepo && variant.productId) {
            const product = await productRepo.findById(variant.productId);
            if (product && product.isActive) {
              name = product.name;
              slug = product.slug;
              taxRatePercent = typeof product.taxRatePercent === 'number' ? product.taxRatePercent : null;
              if (!image && product.thumbnail) {
                image = product.thumbnail;
              }

              if (Number.isFinite(variant.price) && variant.price >= 0) {
                const livePrice = Number(Number(variant.price).toFixed(2));
                const auto = resolveAutomaticOfferDiscount(
                  livePrice,
                  { productId: variant.productId, categoryId: product.categoryId, brandId: product.brandId },
                  activeOffers
                );
                unitPrice = Number((livePrice - auto.unitDiscount).toFixed(2));
                if (auto.unitDiscount > 0) {
                  comparePrice = Math.max(comparePrice || 0, livePrice);
                }
              }
            } else {
              // Product deleted or inactive — mark as orphan
              orphanVariantIds.push(item.variantId);
              continue;
            }
          }
        } else {
          // Variant deleted or inactive — mark as orphan
          orphanVariantIds.push(item.variantId);
          continue;
        }
      } catch (error) {
        orphanVariantIds.push(item.variantId);
        continue;
      }
    }

    if (!name && variantRepo) {
      // Missing required product info — discard orphan placeholder
      orphanVariantIds.push(item.variantId);
      continue;
    }

    enrichedItems.push({
      variantId: item.variantId,
      productId,
      name: name || `Product Variant`,
      slug,
      image: image || '/images/default-product.png',
      color: color || 'Default',
      size: size || 'Standard',
      stock: stock !== undefined ? stock : 99,
      price: unitPrice,
      comparePrice: comparePrice && comparePrice > unitPrice ? comparePrice : null,
      quantity: item.quantity,
      subtotal: Number((unitPrice * item.quantity).toFixed(2)),
      taxRatePercent,
    });
  }

  // Auto-clean orphan or stale items from the database cart
  if (orphanVariantIds.length > 0 && cartRepo) {
    for (const orphanId of orphanVariantIds) {
      cart.removeItem(orphanId);
    }
    await cartRepo.save(cart);
  }

  // Totals reflect live prices of the items actually returned
  const liveTotalPaise = toPaise(enrichedItems.reduce((sum, i) => sum + i.subtotal, 0));
  const liveDiscountPaise = Math.min(liveTotalPaise, Math.max(0, toPaise(cart.discountAmount || 0)));
  const liveTotal = fromPaise(liveTotalPaise);
  const liveDiscount = fromPaise(liveDiscountPaise);

  const storeConfig = await loadStoreCheckoutConfig(getStoreConfig);

  if (enrichedItems.length === 0) {
    return {
      id: cart.id,
      userId: cart.userId,
      items: enrichedItems,
      totalItems: 0,
      totalAmount: 0,
      couponId: cart.couponId,
      discountAmount: 0,
      eligibleShippingSubtotal: 0,
      shippingMode: storeConfig.shippingMode,
      shippingFee: 0,
      freeShippingThreshold: storeConfig.freeShippingThreshold,
      standardShippingFee: storeConfig.standardShippingFee,
      remainingForFreeShipping:
        storeConfig.shippingMode === 'FREE_ABOVE_THRESHOLD' ? storeConfig.freeShippingThreshold : 0,
      taxAmount: 0,
      includedTaxAmount: 0,
      taxRatePercent: storeConfig.taxRatePercent,
      isTaxInclusive: storeConfig.isTaxInclusive,
      finalAmount: 0,
      createdAt: cart.createdAt,
      updatedAt: cart.updatedAt,
    };
  }

  const itemSubtotalsPaise = enrichedItems.map((item) => toPaise(item.subtotal));
  const lineDiscountsPaise = allocateLineDiscountsPaise(itemSubtotalsPaise, liveDiscountPaise);
  const totals = computeAuthoritativeTotalsPaise({
    subtotalPaise: liveTotalPaise,
    discountPaise: liveDiscountPaise,
    storeConfig,
    taxableItems: enrichedItems.map((item, index) => ({
      subtotalPaise: itemSubtotalsPaise[index],
      discountPaise: lineDiscountsPaise[index],
      taxRatePercent: item.taxRatePercent,
    })),
  });

  return {
    id: cart.id,
    userId: cart.userId,
    items: enrichedItems,
    totalItems: enrichedItems.reduce((sum, i) => sum + i.quantity, 0),
    totalAmount: liveTotal,
    couponId: cart.couponId,
    discountAmount: liveDiscount,
    eligibleShippingSubtotal: totals.eligibleShippingSubtotal,
    shippingMode: totals.shippingResult.shippingMode,
    shippingFee: totals.shippingResult.shippingCharge,
    freeShippingThreshold: totals.shippingResult.freeShippingThreshold,
    standardShippingFee: totals.shippingResult.standardShippingFee,
    remainingForFreeShipping: totals.shippingResult.remainingForFreeShipping,
    taxAmount: totals.tax,
    includedTaxAmount: totals.includedTaxAmount,
    taxRatePercent: totals.taxRatePercent,
    isTaxInclusive: totals.isTaxInclusive,
    finalAmount: totals.totalAmount,
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

export class GetCartUseCase implements IUseCase<string, CartResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo?: IProductVariantRepository,
    private readonly productRepo?: IProductRepository,
    private readonly offerRepo?: IOfferRepository,
    private readonly getStoreConfig?: () => Promise<Partial<StoreCheckoutConfig>>
  ) { }

  async execute(userId: string): Promise<CartResponseDTO> {
    let cart = await this.cartRepo.findByUserId(userId);
    if (!cart) {
      cart = Cart.create({ userId, items: [] });
      cart = await this.cartRepo.save(cart);
    }
    return mapToCartResponseDTO(
      cart,
      this.variantRepo,
      this.productRepo,
      this.cartRepo,
      this.offerRepo,
      this.getStoreConfig
    );
  }
}

export class AddItemToCartUseCase implements IUseCase<{ userId: string; data: AddCartItemDTO }, CartResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo: IProductVariantRepository,
    private readonly productRepo?: IProductRepository
  ) { }

  async execute(input: { userId: string; data: AddCartItemDTO }): Promise<CartResponseDTO> {
    const variant = await this.variantRepo.findById(input.data.variantId);
    if (!variant) throw new Error('Product variant not found');
    if (!variant.isActive) throw new Error('Product variant is not active');

    let cart = await this.cartRepo.findByUserId(input.userId);
    if (!cart) {
      cart = Cart.create({ userId: input.userId, items: [] });
    }

    const existingItem = cart.items.find(i => i.variantId === input.data.variantId);
    const currentQty = existingItem ? existingItem.quantity : 0;
    const requestedTotalQty = currentQty + input.data.quantity;

    if (variant.stock < requestedTotalQty) {
      throw new Error(`Insufficient stock. Available stock is ${variant.stock}.`);
    }

    cart.addItem({
      variantId: input.data.variantId,
      quantity: input.data.quantity,
      price: variant.price,
    });

    const savedCart = await this.cartRepo.save(cart);
    return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
  }
}

export class UpdateCartItemUseCase implements IUseCase<{ userId: string; variantId: string; data: UpdateCartItemDTO }, CartResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo?: IProductVariantRepository,
    private readonly productRepo?: IProductRepository
  ) { }

  async execute(input: { userId: string; variantId: string; data: UpdateCartItemDTO }): Promise<CartResponseDTO> {
    let cart = await this.cartRepo.findByUserId(input.userId);
    if (!cart) {
      cart = Cart.create({ userId: input.userId, items: [] });
    }

    if (this.variantRepo && input.data.quantity > 0) {
      const variant = await this.variantRepo.findById(input.variantId);
      if (!variant) throw new Error('Product variant not found');
      if (!variant.isActive) throw new Error('Product variant is not active');
      if (variant.stock < input.data.quantity) {
        throw new Error(`Cannot update quantity to ${input.data.quantity}. Available stock is ${variant.stock}.`);
      }
    }

    cart.updateItemQuantity(input.variantId, input.data.quantity);
    const savedCart = await this.cartRepo.save(cart);

    return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
  }
}

export class RemoveCartItemUseCase implements IUseCase<{ userId: string; variantId: string }, CartResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo?: IProductVariantRepository,
    private readonly productRepo?: IProductRepository
  ) { }

  async execute(input: { userId: string; variantId: string }): Promise<CartResponseDTO> {
    let cart = await this.cartRepo.findByUserId(input.userId);
    if (!cart) {
      cart = Cart.create({ userId: input.userId, items: [] });
      const savedCart = await this.cartRepo.save(cart);
      return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
    }

    cart.removeItem(input.variantId);
    const savedCart = await this.cartRepo.save(cart);

    return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
  }
}

export class ClearCartUseCase implements IUseCase<string, CartResponseDTO> {
  constructor(
    private readonly cartRepo: ICartRepository,
    private readonly variantRepo?: IProductVariantRepository,
    private readonly productRepo?: IProductRepository
  ) { }

  async execute(userId: string): Promise<CartResponseDTO> {
    let cart = await this.cartRepo.findByUserId(userId);
    if (!cart) {
      cart = Cart.create({ userId, items: [] });
      const savedCart = await this.cartRepo.save(cart);
      return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
    }

    cart.clear();
    const savedCart = await this.cartRepo.save(cart);

    return mapToCartResponseDTO(savedCart, this.variantRepo, this.productRepo, this.cartRepo);
  }
}
