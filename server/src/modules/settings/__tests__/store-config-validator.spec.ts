import { storeConfigSchema } from '../presentation/validators/settings.validator';

describe('storeConfigSchema GST identity validation', () => {
  it('accepts matching GSTIN, PAN, state name, and state code', () => {
    expect(storeConfigSchema.safeParse({
      gstin: '32AABCY9876Q1ZB',
      pan: 'AABCY9876Q',
      sellerState: 'Kerala',
      sellerStateCode: '32',
      taxRatePercent: 18,
      isTaxInclusive: true,
      invoicePrefix: 'YOX-26',
    }).success).toBe(true);
  });

  it('rejects a PAN that differs from the PAN embedded in GSTIN', () => {
    const result = storeConfigSchema.safeParse({ gstin: '32AABCY9876Q1ZB', pan: 'AAACY9876Q' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) => issue.path[0] === 'pan')).toBe(true);
  });

  it('rejects seller state code and GSTIN prefix mismatches', () => {
    const result = storeConfigSchema.safeParse({ gstin: '32AABCY9876Q1ZB', sellerStateCode: '27' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) => issue.path[0] === 'sellerStateCode')).toBe(true);
  });

  it('rejects unknown or mismatched seller state codes', () => {
    expect(storeConfigSchema.safeParse({ sellerState: 'Kerala', sellerStateCode: '99' }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ sellerState: 'Kerala', sellerStateCode: '27' }).success).toBe(false);
  });

  it('rejects invalid tax rates, prefixes, and tax-inclusive values', () => {
    expect(storeConfigSchema.safeParse({ taxRatePercent: 101 }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ invoicePrefix: 'A' }).success).toBe(false);
    expect(storeConfigSchema.safeParse({ isTaxInclusive: 'yes' }).success).toBe(false);
  });

  it('rejects an otherwise well-shaped GSTIN with an incorrect check character', () => {
    expect(storeConfigSchema.safeParse({ gstin: '32AABCY9876Q1Z8' }).success).toBe(false);
  });
});
