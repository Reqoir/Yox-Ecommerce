/**
 * @file migrate-refund-indexes-and-reservations.ts
 * @description CLI runner for idempotent refund index & order reservation backfill migration.
 * Usage: npx tsx server/scripts/migrate-refund-indexes-and-reservations.ts [--dry-run]
 * NOTE: Do NOT execute against production without explicit operator approval.
 */

import mongoose from 'mongoose';
import { migrateRefundIndexesAndReservations } from '../src/modules/payments/infrastructure/migrations/migrate-refund-indexes-and-reservations';

if (require.main === module) {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yox_ecommerce';
  mongoose
    .connect(mongoUri)
    .then(async () => {
      const res = await migrateRefundIndexesAndReservations();
      console.log(JSON.stringify(res, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[REFUND MIGRATION ERROR]', err.message);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
}
