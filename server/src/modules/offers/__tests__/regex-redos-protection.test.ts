/**
 * @file regex-redos-protection.test.ts
 * @description Phase 5.2A MongoDB Regex Injection & ReDoS Protection Tests (SEC-504)
 *
 * Verifies:
 *  - escapeRegex helper escapes metacharacters: . * + ? ^ $ { } ( ) | [ ] \
 *  - Ordinary text returns unchanged
 *  - Empty / whitespace / non-string inputs are safely handled
 *  - ReDoS payloads like (a+)+ are escaped to \(a\+\)\+
 *  - Unclosed brackets like [admin are escaped to \[admin
 *  - offerListQuerySchema enforces string type & 100 character maximum length
 *  - orderListQuerySchema enforces string type & 100 character maximum length
 *  - OfferRepository and OrderRepository build safe regex filters without throwing
 */

import { escapeRegex } from '@shared/utils/validation.helper';
import { offerListQuerySchema } from '../application/dtos/offer.dto';
import { orderListQuerySchema } from '../../orders/application/validators/order.validator';
import { OfferRepository } from '../infrastructure/repositories/offer.repository';
import { OrderRepository } from '../../orders/infrastructure/repositories/order.repository';

// Mock Mongoose models to capture filter objects
let capturedOfferFilter: any = null;
let capturedOrderFilter: any = null;

jest.mock('../infrastructure/models/offer.model', () => ({
  OfferModel: {
    find: jest.fn((filter: any) => {
      capturedOfferFilter = filter;
      return {
        sort: () => ({
          skip: () => ({
            limit: () => ({
              maxTimeMS: () => ({
                exec: async () => [],
              }),
            }),
          }),
        }),
      };
    }),
    countDocuments: jest.fn(() => {
      return {
        maxTimeMS: () => ({
          exec: async () => 0,
        }),
      };
    }),
  },
}));

jest.mock('../../orders/infrastructure/models/order.model', () => ({
  OrderModel: {
    find: jest.fn((filter: any) => {
      capturedOrderFilter = filter;
      return {
        sort: () => ({
          skip: () => ({
            limit: () => ({
              maxTimeMS: () => ({
                exec: async () => [],
              }),
            }),
          }),
        }),
      };
    }),
    countDocuments: jest.fn(() => {
      return {
        maxTimeMS: () => ({
          exec: async () => 0,
        }),
      };
    }),
  },
}));

describe('SEC-504: Regex Injection & ReDoS Protection', () => {
  describe('1. escapeRegex Unit Tests', () => {
    it('returns ordinary alphanumeric text unchanged', () => {
      expect(escapeRegex('SummerSale2026')).toBe('SummerSale2026');
      expect(escapeRegex('order 12345')).toBe('order 12345');
    });

    it('escapes dots, stars, plus signs, and question marks', () => {
      expect(escapeRegex('item.name*test+extra?')).toBe('item\\.name\\*test\\+extra\\?');
    });

    it('escapes parentheses and square brackets', () => {
      expect(escapeRegex('(summer)[exclusive]')).toBe('\\(summer\\)\\[exclusive\\]');
    });

    it('escapes backslashes, carets, dollars, and pipes', () => {
      expect(escapeRegex('a\\b^c$d|e')).toBe('a\\\\b\\^c\\$d\\|e');
    });

    it('escapes ReDoS payload patterns into safe literal strings', () => {
      const redosPayload = '((a+)+)+$';
      const escaped = escapeRegex(redosPayload);
      expect(escaped).toBe('\\(\\(a\\+\\)\\+\\)\\+\\$');
      // When compiled by RegExp, it must NOT throw and must match literal strings
      const compiled = new RegExp(escaped, 'i');
      expect(compiled.test('((a+)+)+$')).toBe(true);
      expect(compiled.test('aaaaaaaaaaaaaaa')).toBe(false);
    });

    it('handles unclosed brackets safely without throwing RegExp syntax errors', () => {
      const unclosed = '[a-z';
      const escaped = escapeRegex(unclosed);
      expect(escaped).toBe('\\[a-z');
      expect(() => new RegExp(escaped, 'i')).not.toThrow();
    });

    it('safely handles empty strings and non-string inputs', () => {
      expect(escapeRegex('')).toBe('');
      expect(escapeRegex(null as any)).toBe('');
      expect(escapeRegex(undefined as any)).toBe('');
    });
  });

  describe('2. Query Schema Validation Tests (Offers & Orders)', () => {
    it('offerListQuerySchema accepts valid search strings up to 100 chars', () => {
      const valid = offerListQuerySchema.parse({ search: 'Winter Jacket', page: '1', limit: '20' });
      expect(valid.search).toBe('Winter Jacket');
      expect(valid.page).toBe(1);
      expect(valid.limit).toBe(20);
    });

    it('offerListQuerySchema rejects search strings exceeding 100 characters', () => {
      const oversized = 'a'.repeat(101);
      expect(() => offerListQuerySchema.parse({ search: oversized })).toThrow(/cannot exceed 100 characters/i);
    });

    it('orderListQuerySchema accepts valid search strings up to 100 chars', () => {
      const valid = orderListQuerySchema.parse({ search: 'ORD-2026-999', page: '2', limit: '10' });
      expect(valid.search).toBe('ORD-2026-999');
      expect(valid.page).toBe(2);
      expect(valid.limit).toBe(10);
    });

    it('orderListQuerySchema rejects search strings exceeding 100 characters', () => {
      const oversized = 'b'.repeat(101);
      expect(() => orderListQuerySchema.parse({ search: oversized })).toThrow(/cannot exceed 100 characters/i);
    });
  });

  describe('3. Repository Integration & Filter Construction', () => {
    const offerRepo = new OfferRepository();
    const orderRepo = new OrderRepository();

    beforeEach(() => {
      capturedOfferFilter = null;
      capturedOrderFilter = null;
      jest.clearAllMocks();
    });

    it('OfferRepository escapes special regex characters before building $or query', async () => {
      await offerRepo.findAll({ search: '10% Off (Special)*' });
      expect(capturedOfferFilter).toBeDefined();
      expect(capturedOfferFilter.$or).toBeDefined();
      expect(capturedOfferFilter.$or).toEqual([
        { title: { $regex: '10% Off \\(Special\\)\\*', $options: 'i' } },
        { code: { $regex: '10% Off \\(Special\\)\\*', $options: 'i' } },
        { description: { $regex: '10% Off \\(Special\\)\\*', $options: 'i' } },
      ]);
    });

    it('OfferRepository ignores empty / whitespace search query without building $or filter', async () => {
      await offerRepo.findAll({ search: '   ' });
      expect(capturedOfferFilter.$or).toBeUndefined();
    });

    it('OrderRepository escapes special regex characters before building $or query', async () => {
      await orderRepo.findAllOrders({ search: 'ORD+2026?.[test]' });
      expect(capturedOrderFilter).toBeDefined();
      expect(capturedOrderFilter.$or).toBeDefined();
      expect(capturedOrderFilter.$or).toEqual([
        { orderNumber: { $regex: 'ORD\\+2026\\?\\.\\[test\\]', $options: 'i' } },
        { 'shippingAddress.fullName': { $regex: 'ORD\\+2026\\?\\.\\[test\\]', $options: 'i' } },
        { 'shippingAddress.phone': { $regex: 'ORD\\+2026\\?\\.\\[test\\]', $options: 'i' } },
      ]);
    });

    it('OrderRepository bounds maximum search slice to 100 characters', async () => {
      const longInput = 'x'.repeat(150);
      await orderRepo.findAllOrders({ search: longInput });
      expect(capturedOrderFilter.$or[0].orderNumber.$regex).toHaveLength(100);
    });
  });
});
