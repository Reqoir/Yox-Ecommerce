/**
 * @file migrate-refund-indexes-and-reservations.ts
 * @layer Infrastructure › Migrations
 * @description Idempotent, non-destructive MongoDB migration for:
 * 1. Replacing legacy `refunds.returnId` unique index with `returnId_1_active_partial`
 *    restricted to `{ returnId: { $type: 'string' }, status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] } }`
 *    so historical FAILED refunds are preserved while duplicate active/completed refunds remain blocked.
 * 2. Backfilling `orders.reservedRefundAmount` from existing COMPLETED + PROCESSING refunds.
 */

import mongoose from 'mongoose';

const TARGET_RETURN_INDEX = 'returnId_1_active_partial';

export async function migrateRefundIndexesAndReservations(options: { dryRun?: boolean } = {}) {
  const dryRun = options.dryRun ?? process.argv.includes('--dry-run');
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('MongoDB connection is not initialized.');
  }

  const refundsCol = db.collection('refunds');
  const ordersCol = db.collection('orders');

  // 1. Pre-flight inspection on refunds
  const explicitNullReturnIds = await refundsCol.countDocuments({
    returnId: { $type: 'null' },
  });
  const duplicateActiveReturns = await refundsCol
    .aggregate([
      {
        $match: {
          returnId: { $type: 'string' },
          status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
        },
      },
      { $group: { _id: '$returnId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  if (duplicateActiveReturns.length > 0) {
    throw new Error(
      `[MIGRATION ABORTED] Detected ${duplicateActiveReturns.length} duplicate active/completed returnId(s) in refunds. ` +
        `Sample: ${duplicateActiveReturns.slice(0, 5).map((d) => d._id).join(', ')}`
    );
  }

  const existingIndexes = await refundsCol.indexes();
  const isTargetReturnIndex = (idx: any) =>
    idx.unique === true &&
    idx.key &&
    Object.keys(idx.key).length === 1 &&
    idx.key.returnId === 1 &&
    idx.partialFilterExpression?.returnId?.$type === 'string' &&
    Array.isArray(idx.partialFilterExpression?.status?.$in);

  const hasTargetIndex = existingIndexes.some(isTargetReturnIndex);
  const legacyReturnIndexes = existingIndexes.filter(
    (idx) =>
      idx.key &&
      Object.keys(idx.key).length === 1 &&
      idx.key.returnId === 1 &&
      !isTargetReturnIndex(idx)
  );

  // 1b. Validate consistency of historical refunds & parent orders (fail closed on corrupt data)
  const committedRefunds = await refundsCol
    .find({ status: { $in: ['COMPLETED', 'PROCESSING', 'PENDING'] } })
    .toArray();

  const orderAggMap = new Map<
    string,
    {
      completedTotal: number;
      activeRefunds: Array<{
        refundDocId: any;
        reservationKey: string;
        amount: number;
        returnId: string | null;
        fencingToken: string;
        createdAt: Date;
      }>;
    }
  >();

  for (const r of committedRefunds) {
    if (!r.orderId || typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount <= 0) {
      throw new Error(
        `[MIGRATION ABORTED] Invalid refund record ${r._id}: missing orderId or non-positive amount (${r.amount}).`
      );
    }
    const orderIdStr = String(r.orderId);
    if (!orderAggMap.has(orderIdStr)) {
      orderAggMap.set(orderIdStr, { completedTotal: 0, activeRefunds: [] });
    }
    const bucket = orderAggMap.get(orderIdStr)!;
    const rounded = Number(Number(r.amount).toFixed(2));
    if (r.status === 'COMPLETED') {
      bucket.completedTotal = Number((bucket.completedTotal + rounded).toFixed(2));
    } else {
      const reservationKey =
        r.reservationKey ||
        (r.returnId ? `return:${r.returnId}` : `direct:${orderIdStr}:${String(r._id)}`);
      bucket.activeRefunds.push({
        refundDocId: r._id,
        reservationKey,
        amount: rounded,
        returnId: r.returnId ?? null,
        fencingToken: r.fencingToken || `migrated_${String(r._id)}`,
        createdAt: r.createdAt ? new Date(r.createdAt) : new Date(),
      });
    }
  }

  for (const [orderIdStr, bucket] of orderAggMap.entries()) {
    const oid: any = mongoose.Types.ObjectId.isValid(orderIdStr)
      ? new mongoose.Types.ObjectId(orderIdStr)
      : orderIdStr;
    const orderDoc = await ordersCol.findOne({ _id: oid });
    if (!orderDoc) {
      throw new Error(
        `[MIGRATION ABORTED] Refund references missing order ${orderIdStr}. Cannot fabricate order balance.`
      );
    }
    const reservedTotal = Number(
      bucket.activeRefunds.reduce((sum, item) => sum + item.amount, 0).toFixed(2)
    );
    if (bucket.completedTotal + reservedTotal > Number(orderDoc.totalAmount) + 0.01) {
      throw new Error(
        `[MIGRATION ABORTED] Order ${orderIdStr} has inconsistent refunds (${bucket.completedTotal} completed + ${reservedTotal} reserved > ${orderDoc.totalAmount} totalAmount).`
      );
    }
  }

  const preflight = {
    dryRun,
    explicitNullReturnIds,
    duplicateActiveReturns: duplicateActiveReturns.length,
    hasTargetIndex,
    legacyReturnIndexNames: legacyReturnIndexes.map((i) => i.name),
    ordersToBackfillCount: orderAggMap.size,
  };

  if (dryRun) {
    return { status: 'DRY_RUN_READY', preflight };
  }

  // 2. Non-destructive cleanup of explicit BSON null returnIds
  let unsetReturnIds = 0;
  if (explicitNullReturnIds > 0) {
    const res = await refundsCol.updateMany(
      { returnId: { $type: 'null' } },
      { $unset: { returnId: '' } }
    );
    unsetReturnIds = res.modifiedCount;
  }

  // 3. Create new partial unique index BEFORE dropping legacy index
  if (!hasTargetIndex) {
    await refundsCol.createIndex(
      { returnId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          returnId: { $type: 'string' },
          status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
        },
        background: true,
        name: TARGET_RETURN_INDEX,
      }
    );
  }

  // 4. Verify new index definition before dropping legacy
  const postIndexes = await refundsCol.indexes();
  const verifiedIndex = postIndexes.find(isTargetReturnIndex);
  if (!verifiedIndex) {
    throw new Error('[MIGRATION FAILED] Target refund returnId partial unique index not verified. Legacy retained.');
  }

  const droppedLegacyNames: string[] = [];
  for (const legacy of legacyReturnIndexes) {
    if (legacy.name && legacy.name !== '_id_') {
      await refundsCol.dropIndex(legacy.name);
      droppedLegacyNames.push(legacy.name);
    }
  }

  // 5. Idempotently backfill refund.reservationKey, orders.refundedAmount, orders.reservedRefundAmount, and orders.activeRefundReservations
  let ordersUpdated = 0;
  for (const [orderIdStr, bucket] of orderAggMap.entries()) {
    const oid: any = mongoose.Types.ObjectId.isValid(orderIdStr)
      ? new mongoose.Types.ObjectId(orderIdStr)
      : orderIdStr;

    const existingOrder = await ordersCol.findOne({ _id: oid });
    const existingActive: any[] = Array.isArray(existingOrder?.activeRefundReservations)
      ? existingOrder.activeRefundReservations
      : [];

    const mergedByKey = new Map<string, any>();
    for (const existing of existingActive) {
      if (existing?.reservationKey) {
        mergedByKey.set(existing.reservationKey, existing);
      }
    }

    for (const item of bucket.activeRefunds) {
      await refundsCol.updateOne(
        { _id: item.refundDocId, $or: [{ reservationKey: { $exists: false } }, { reservationKey: null }] },
        { $set: { reservationKey: item.reservationKey, fencingToken: item.fencingToken } }
      );
      if (!mergedByKey.has(item.reservationKey)) {
        mergedByKey.set(item.reservationKey, {
          reservationKey: item.reservationKey,
          amount: item.amount,
          returnId: item.returnId,
          fencingToken: item.fencingToken,
          status: 'PERSISTED',
          leaseExpiresAt: item.createdAt,
          recoveryToken: null,
          createdAt: item.createdAt,
        });
      }
    }

    const activeRefundReservations = Array.from(mergedByKey.values());
    const reservedTotal = Number(
      activeRefundReservations.reduce((sum, item) => sum + Number(item.amount || 0), 0).toFixed(2)
    );

    const res = await ordersCol.updateOne(
      { _id: oid },
      {
        $set: {
          refundedAmount: bucket.completedTotal,
          reservedRefundAmount: reservedTotal,
          activeRefundReservations,
        },
      }
    );
    ordersUpdated += res.modifiedCount;
  }

  return {
    status: 'SUCCESS',
    preflight,
    unsetReturnIds,
    droppedLegacyNames,
    ordersUpdated,
    activeIndex: verifiedIndex,
  };
}
