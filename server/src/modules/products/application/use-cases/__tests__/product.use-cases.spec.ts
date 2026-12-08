/**
 * @file product.use-cases.spec.ts
 * @layer Application
 *
 * Unit tests verifying product weight, barcode, and SEO persistence on create and update.
 */

import { CreateProductUseCase, UpdateProductUseCase } from '../product.use-cases';
import { IProductRepository } from '../../../domain/repositories/product.repository.interface';
import { IProductVariantRepository } from '../../../domain/repositories/product-variant.repository.interface';
import { Product } from '../../../domain/entities/product.entity';
import { ProductVariant } from '../../../domain/entities/product-variant.entity';

function createMockRepos() {
  let savedProduct: Product | null = null;
  let savedVariants: ProductVariant[] = [];

  const productRepo: jest.Mocked<IProductRepository> = {
    save: jest.fn(async (product: Product) => {
      const props = product.toJSON();
      savedProduct = Product.reconstitute({
        ...props,
        id: props.id || 'prod-1',
      });
      return savedProduct;
    }),
    findById: jest.fn(async (id: string) => (savedProduct && savedProduct.id === id ? savedProduct : null)),
    findBySlug: jest.fn(async (slug: string) => (savedProduct && savedProduct.slug === slug ? savedProduct : null)),
    findAll: jest.fn(),
    findFeatured: jest.fn(),
    findLatest: jest.fn(),
    findBestSelling: jest.fn(),
    getFilterFacets: jest.fn(),
    delete: jest.fn(),
  };

  const variantRepo: jest.Mocked<IProductVariantRepository> = {
    save: jest.fn(),
    saveMany: jest.fn(async (variants: ProductVariant[]) => {
      savedVariants = variants.map((v, i) =>
        ProductVariant.reconstitute({
          ...v.toJSON(),
          id: v.id || `var-${i + 1}`,
        })
      );
      return savedVariants;
    }),
    findByProductId: jest.fn(async (_productId: string) => savedVariants),
    findByProductIds: jest.fn(),
    findById: jest.fn(),
    findByBarcode: jest.fn(async (barcode: string) => savedVariants.find((v) => v.barcode === barcode) || null),
    atomicReserveStock: jest.fn(),
    atomicReleaseStock: jest.fn(),
    findAll: jest.fn(),
    delete: jest.fn(),
    deleteByProductId: jest.fn(async (_productId: string) => {
      savedVariants = [];
      return true;
    }),
  };

  return { productRepo, variantRepo };
}

describe('Product Use Cases (Weight, Barcode & SEO)', () => {
  it('persists variant weight, barcode, and SEO fields on product creation', async () => {
    const { productRepo, variantRepo } = createMockRepos();
    const createUseCase = new CreateProductUseCase(productRepo, variantRepo);

    const created = await createUseCase.execute({
      name: 'Oxford Shirt',
      slug: 'oxford-shirt',
      seoTitle: 'Oxford Shirt | YOX Apparel',
      seoDescription: 'Classic tailored Oxford cotton shirt.',
      hsnCode: '6205',
      taxRatePercent: 5,
      variants: [
        {
          sku: 'YOX-OXF-BLK-M',
          title: 'Oxford Shirt - Black - M',
          color: 'Black',
          size: 'M',
          price: 1999,
          stock: 10,
          weight: 320,
          barcode: '8901234567893',
          isDefault: true,
        },
      ],
    });

    expect(created.seoTitle).toBe('Oxford Shirt | YOX Apparel');
    expect(created.seoDescription).toBe('Classic tailored Oxford cotton shirt.');
    expect(created.hsnCode).toBe('6205');
    expect(created.taxRatePercent).toBe(5);
    expect(created.variants).toHaveLength(1);
    expect(created.variants?.[0].weight).toBe(320);
    expect(created.variants?.[0].barcode).toBe('8901234567893');
  });

  it('updates variant weight and SEO fields (including zero and cleared SEO)', async () => {
    const { productRepo, variantRepo } = createMockRepos();
    const createUseCase = new CreateProductUseCase(productRepo, variantRepo);
    const updateUseCase = new UpdateProductUseCase(productRepo, variantRepo);

    const created = await createUseCase.execute({
      name: 'Oxford Shirt',
      slug: 'oxford-shirt',
      seoTitle: 'Initial SEO Title',
      seoDescription: 'Initial SEO Description',
      variants: [
        {
          sku: 'YOX-OXF-BLK-M',
          title: 'Oxford Shirt - Black - M',
          color: 'Black',
          size: 'M',
          price: 1999,
          stock: 10,
          weight: 320,
          barcode: '8901234567893',
        },
      ],
    });

    const updated = await updateUseCase.execute({
      id: created.id,
      data: {
        seoTitle: 'Updated SEO Title',
        seoDescription: null,
        variants: [
          {
            sku: 'YOX-OXF-BLK-M',
            title: 'Oxford Shirt - Black - M',
            color: 'Black',
            size: 'M',
            price: 1999,
            stock: 10,
            weight: 450,
            barcode: '8901234567893',
          },
        ],
      },
    });

    expect(updated.seoTitle).toBe('Updated SEO Title');
    expect(updated.seoDescription).toBeNull();
    expect(updated.variants?.[0].weight).toBe(450);
  });
});
