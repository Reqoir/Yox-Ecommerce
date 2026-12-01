/**
 * @file migrate-audit-outbox-index.ts
 * @description CLI runner for the idempotent, non-destructive MongoDB index migration on `audit_logs.outboxEventId`.
 *
 * Usage:
 *   npx tsx server/scripts/migrate-audit-outbox-index.ts [--dry-run]
 *
 * NOTE: Do NOT run against production without operator approval.
 */

import mongoose from 'mongoose';
import { migrateAuditOutboxIndex } from '../src/modules/audit-logs/infrastructure/migrations/migrate-audit-outbox-index';

export { migrateAuditOutboxIndex };

if (require.main === module) {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yox_ecommerce';
  mongoose
    .connect(mongoUri)
    .then(async () => {
      const result = await migrateAuditOutboxIndex();
      console.log(JSON.stringify(result, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[MIGRATION ERROR]', err.message);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
}
