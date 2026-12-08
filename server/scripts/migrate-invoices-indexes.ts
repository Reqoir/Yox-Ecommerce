/**
 * @file migrate-invoices-indexes.ts
 * @description Explicit, non-destructive MongoDB index migration for Invoices, InvoiceCounters, and Warehouses.
 * Production MongoDB keeps autoIndex disabled; run this script during controlled deployment windows.
 *
 * Usage:
 *   npx tsx scripts/migrate-invoices-indexes.ts
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { InvoiceModel } from '../src/modules/invoices/infrastructure/models/invoice.model';
import { InvoiceCounterModel } from '../src/modules/invoices/infrastructure/models/invoice-counter.model';
import { WarehouseModel } from '../src/modules/settings/infrastructure/models/warehouse.model';

async function migrate() {
  const uri = process.env['MONGODB_URI'];
  if (!uri) {
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db!;

  // 1. Warehouse safety check: ensure at most one primary warehouse exists before creating uniq_primary_warehouse
  const primaryCount = await WarehouseModel.countDocuments({ isPrimary: true });
  if (primaryCount > 1) {
    throw new Error(
      `Found ${primaryCount} primary warehouses in DB. Resolve duplicate isPrimary=true records manually before creating uniq_primary_warehouse index.`
    );
  }

  // 2. Invoice safety checks before unique index creation
  const existingCollections = await db.listCollections({ name: 'invoices' }).toArray();
  if (existingCollections.length > 0) {
    const dupInvoices = await db
      .collection('invoices')
      .aggregate([
        { $group: { _id: '$invoiceNumber', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray();
    if (dupInvoices.length > 0) {
      throw new Error(
        `Found ${dupInvoices.length} duplicate invoiceNumber entries. Resolve manually before index creation.`
      );
    }

    const dupTaxPerOrder = await db
      .collection('invoices')
      .aggregate([
        { $match: { documentType: 'TAX_INVOICE' } },
        { $group: { _id: '$orderId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray();
    if (dupTaxPerOrder.length > 0) {
      throw new Error(
        `Found ${dupTaxPerOrder.length} duplicate TAX_INVOICE records for the same orderId. Resolve manually.`
      );
    }

    const dupCreditPerRefund = await db
      .collection('invoices')
      .aggregate([
        { $match: { documentType: 'CREDIT_NOTE', refundId: { $type: 'string' } } },
        { $group: { _id: { orderId: '$orderId', refundId: '$refundId' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ])
      .toArray();
    if (dupCreditPerRefund.length > 0) {
      throw new Error(
        `Found ${dupCreditPerRefund.length} duplicate CREDIT_NOTE records for the same (orderId, refundId).`
      );
    }

    // Safely drop legacy single-credit-note index if present
    const indexes = await db.collection('invoices').listIndexes().toArray();
    if (indexes.some((idx) => idx.name === 'uniq_invoice_per_order_type')) {
      await db.collection('invoices').dropIndex('uniq_invoice_per_order_type');
      console.log('Dropped legacy index uniq_invoice_per_order_type');
    }
  }

  await InvoiceModel.createIndexes();
  await InvoiceCounterModel.createIndexes();

  // Only create warehouse indexes if uniq_primary_warehouse does not yet exist
  const whCollections = await db.listCollections({ name: 'warehouses' }).toArray();
  const whIndexes = whCollections.length > 0 ? await db.collection('warehouses').listIndexes().toArray() : [];
  if (!whIndexes.some((idx) => idx.name === 'uniq_primary_warehouse')) {
    await WarehouseModel.createIndexes();
  }

  console.log('MIGRATE_INVOICES_AND_WAREHOUSES_INDEXES_OK');
  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
