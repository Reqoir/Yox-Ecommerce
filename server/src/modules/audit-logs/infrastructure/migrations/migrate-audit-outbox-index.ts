/**
 * @file migrate-audit-outbox-index.ts
 * @layer Infrastructure › Migrations
 * @description Idempotent, non-destructive MongoDB index migration for `audit_logs.outboxEventId`.
 * Replaces any legacy sparse/non-partial unique index with a partial unique index restricted to
 * string values, unsets explicit BSON null values, detects duplicate string IDs before index
 * creation, and preserves uniqueness protection if any pre-flight or creation step fails.
 */

import mongoose from 'mongoose';

const TARGET_INDEX_NAME = 'outboxEventId_1_partial';

export async function migrateAuditOutboxIndex(options: { dryRun?: boolean } = {}) {
  const dryRun = options.dryRun ?? process.argv.includes('--dry-run');
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('MongoDB connection is not initialized.');
  }

  const collection = db.collection('audit_logs');

  // 1. Pre-flight inspection
  const explicitBsonNullCount = await collection.countDocuments({
    outboxEventId: { $type: 'null' },
  });
  const stringCount = await collection.countDocuments({
    outboxEventId: { $type: 'string' },
  });
  const missingCount = await collection.countDocuments({
    outboxEventId: { $exists: false },
  });

  // Detect duplicate non-null string outboxEventIds BEFORE creating unique index
  const duplicates = await collection
    .aggregate([
      { $match: { outboxEventId: { $type: 'string' } } },
      { $group: { _id: '$outboxEventId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  if (duplicates.length > 0) {
    throw new Error(
      `[MIGRATION ABORTED] Detected ${duplicates.length} duplicate string outboxEventId(s). ` +
        `Existing uniqueness protection left untouched. Sample: ${duplicates
          .slice(0, 5)
          .map((d) => d._id)
          .join(', ')}`
    );
  }

  const existingIndexes = await collection.indexes();
  const isTargetPartialIndex = (idx: any) =>
    idx.unique === true &&
    idx.key &&
    Object.keys(idx.key).length === 1 &&
    idx.key.outboxEventId === 1 &&
    idx.partialFilterExpression?.outboxEventId?.$type === 'string';

  const hasPartialIndex = existingIndexes.some(isTargetPartialIndex);
  const legacyIndexes = existingIndexes.filter(
    (idx) =>
      idx.key &&
      Object.keys(idx.key).length === 1 &&
      idx.key.outboxEventId === 1 &&
      !isTargetPartialIndex(idx)
  );

  const preflight = {
    dryRun,
    explicitBsonNullCount,
    stringCount,
    missingCount,
    duplicateStringIds: duplicates.length,
    hasPartialIndex,
    legacyIndexNames: legacyIndexes.map((idx) => idx.name),
  };

  if (dryRun) {
    return { status: 'DRY_RUN_READY', preflight };
  }

  // 2. Non-destructive cleanup of explicit BSON null values
  let unsetModified = 0;
  if (explicitBsonNullCount > 0) {
    const unsetRes = await collection.updateMany(
      { outboxEventId: { $type: 'null' } },
      { $unset: { outboxEventId: '' } }
    );
    unsetModified = unsetRes.modifiedCount;
  }

  // 3. Create new partial unique index BEFORE dropping legacy index so uniqueness is never absent
  if (!hasPartialIndex) {
    await collection.createIndex(
      { outboxEventId: 1 },
      {
        unique: true,
        partialFilterExpression: { outboxEventId: { $type: 'string' } },
        background: true,
        name: TARGET_INDEX_NAME,
      }
    );
  }

  // 4. Post-flight verification before dropping legacy sparse/non-partial index
  const postCreateIndexes = await collection.indexes();
  const verifiedPartial = postCreateIndexes.find(isTargetPartialIndex);

  if (!verifiedPartial) {
    throw new Error(
      '[MIGRATION FAILED] Partial unique index could not be verified after creation. Legacy index retained.'
    );
  }

  // 5. Drop legacy index(es) on outboxEventId only after new partial unique index is verified active
  const droppedLegacyNames: string[] = [];
  for (const legacyIdx of legacyIndexes) {
    if (legacyIdx.name && legacyIdx.name !== '_id_') {
      await collection.dropIndex(legacyIdx.name);
      droppedLegacyNames.push(legacyIdx.name);
    }
  }

  const remainingBsonNulls = await collection.countDocuments({
    outboxEventId: { $type: 'null' },
  });

  return {
    status: 'SUCCESS',
    preflight,
    unsetModified,
    droppedLegacy: droppedLegacyNames.length > 0,
    droppedLegacyNames,
    remainingBsonNulls,
    activeIndex: verifiedPartial,
  };
}
