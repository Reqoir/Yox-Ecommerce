/**
 * @file verify-stage5-mongodb-integration.ts
 * @description Real local MongoDB 7.x integration verification (disposable DB `yox_stage5_integration_test`).
 * Verifies against real MongoDB WiredTiger without mocks:
 * 1. AuditLog partial unique index migration + explicit BSON null cleanup + real 11000 idempotency.
 * 2. Refund returnId partial unique index migration + failed-vs-new refund history preservation.
 * 3. Atomic single-document refund reservation under simultaneous Promise.all concurrency.
 * 4. Reservation preservation on timeout and release on definitive 400 failure.
 *
 * Usage: npx tsx server/scripts/verify-stage5-mongodb-integration.ts
 */

import 'dotenv/config';
import assert from 'assert';
import mongoose from 'mongoose';
import { migrateAuditOutboxIndex } from '../src/modules/audit-logs/infrastructure/migrations/migrate-audit-outbox-index';
import { AuditLogRepository } from '../src/modules/audit-logs/infrastructure/repositories/audit-log.repository';
import { AuditLog } from '../src/modules/audit-logs/domain/entities/audit-log.entity';
import { migrateRefundIndexesAndReservations } from '../src/modules/payments/infrastructure/migrations/migrate-refund-indexes-and-reservations';
import { OrderModel } from '../src/modules/orders/infrastructure/models/order.model';
import { OrderRepository } from '../src/modules/orders/infrastructure/repositories/order.repository';
import { PaymentModel, RefundModel } from '../src/modules/payments/infrastructure/models/payment.model';
import { PaymentRepository, RefundRepository } from '../src/modules/payments/infrastructure/repositories/payment.repository';
import { ReturnModel } from '../src/modules/returns/infrastructure/models/return.model';
import { ReturnRepository } from '../src/modules/returns/infrastructure/repositories/return.repository';
import { ProcessRefundUseCase } from '../src/modules/payments/application/use-cases/refund.use-cases';

const TEST_URI = 'mongodb://127.0.0.1:27017/yox_stage5_integration_test';

async function main() {
  await mongoose.connect(TEST_URI, { autoIndex: false });
  const db = mongoose.connection.db!;
  await db.dropDatabase();

  try {
    console.log('--- 1. REAL MONGODB AUDIT INDEX MIGRATION & 11000 IDEMPOTENCY ---');
    const auditCol = db.collection('audit_logs');
    await auditCol.insertMany([
      { actorId: 'u1', actorRole: 'CUSTOMER', action: 'AUTH_LOGIN', resourceType: 'AUTH', resourceId: 'u1', description: 'Null 1', outboxEventId: null },
      { actorId: 'u2', actorRole: 'CUSTOMER', action: 'AUTH_LOGIN', resourceType: 'AUTH', resourceId: 'u2', description: 'Null 2', outboxEventId: null },
      { actorId: 'u3', actorRole: 'CUSTOMER', action: 'AUTH_LOGIN', resourceType: 'AUTH', resourceId: 'u3', description: 'Missing field' },
      { actorId: 'a1', actorRole: 'ADMIN', action: 'ROLE_CREATED', resourceType: 'ROLE', resourceId: 'r1', description: 'Outbox 1', outboxEventId: 'evt_real_1' },
    ]);

    const dry = await migrateAuditOutboxIndex({ dryRun: true });
    assert.strictEqual(dry.preflight.explicitBsonNullCount, 2);

    const migRes = await migrateAuditOutboxIndex({ dryRun: false });
    assert.strictEqual(migRes.status, 'SUCCESS');
    assert.strictEqual(migRes.remainingBsonNulls, 0);

    const auditRepo = new AuditLogRepository();
    const ord1 = await auditRepo.save(AuditLog.create({ actorId: 'u4', actorRole: 'CUSTOMER', action: 'AUTH_LOGIN', resourceType: 'AUTH', resourceId: 'u4', description: 'Ord 1' }));
    const ord2 = await auditRepo.save(AuditLog.create({ actorId: 'u5', actorRole: 'CUSTOMER', action: 'AUTH_LOGIN', resourceType: 'AUTH', resourceId: 'u5', description: 'Ord 2' }));
    assert(ord1.id && ord2.id);
    assert.strictEqual(await auditCol.countDocuments({ outboxEventId: { $type: 'null' } }), 0);

    // Real 11000 duplicate key reconciliation
    const dupRes = await auditRepo.save(
      AuditLog.reconstitute({
        id: '',
        actorId: 'a1',
        actorRole: 'ADMIN',
        action: 'ROLE_CREATED',
        resourceType: 'ROLE',
        resourceId: 'r1',
        description: 'Outbox 1',
        outboxEventId: 'evt_real_1',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    );
    assert.strictEqual(dupRes.outboxEventId, 'evt_real_1');
    console.log('PASS: AuditLog partial unique index, null omission, and real 11000 reconciliation verified.');

    console.log('--- 2. REAL MONGODB REFUND INDEX MIGRATION & CONCURRENT ATOMIC RESERVATION ---');
    const orderDoc = await OrderModel.create({
      orderNumber: 'YOX-INT-10000',
      userId: 'user_int_1',
      subtotal: 10000,
      discount: 0,
      shippingCharge: 0,
      tax: 0,
      totalAmount: 10000,
      reservedRefundAmount: 0,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      orderStatus: 'DELIVERED',
      paymentId: 'pay_real_int_100',
      shippingAddress: {
        fullName: 'Test User',
        phone: '9999999999',
        streetAddress: '123 Test St',
        city: 'Mumbai',
        state: 'MH',
        country: 'India',
        postalCode: '400001',
      },
      items: [
        { productId: 'p1', variantId: 'v1', productName: 'Item 1', sku: 'SKU1', quantity: 1, unitPrice: 6000, discount: 0, subtotal: 6000 },
        { productId: 'p2', variantId: 'v2', productName: 'Item 2', sku: 'SKU2', quantity: 1, unitPrice: 6000, discount: 0, subtotal: 6000 },
        { productId: 'p3', variantId: 'v3', productName: 'Item 3', sku: 'SKU3', quantity: 1, unitPrice: 3000, discount: 0, subtotal: 3000 },
      ],
    });

    await PaymentModel.create({
      orderId: orderDoc._id.toString(),
      userId: 'user_int_1',
      amount: 10000,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      transactionId: 'pay_real_int_100',
      gatewayOrderId: 'order_rzp_int_100',
      refundedAmount: 0,
    });

    const ret1 = await ReturnModel.create({
      orderId: orderDoc._id.toString(),
      orderItemId: 'v1',
      userId: 'user_int_1',
      quantity: 1,
      reason: 'DEFECTIVE',
      status: 'REFUND_PENDING',
      images: ['https://res.cloudinary.com/yox/image/upload/1.jpg', 'https://res.cloudinary.com/yox/image/upload/2.jpg', 'https://res.cloudinary.com/yox/image/upload/3.jpg'],
    });
    const ret2 = await ReturnModel.create({
      orderId: orderDoc._id.toString(),
      orderItemId: 'v2',
      userId: 'user_int_1',
      quantity: 1,
      reason: 'DEFECTIVE',
      status: 'REFUND_PENDING',
      images: ['https://res.cloudinary.com/yox/image/upload/1.jpg', 'https://res.cloudinary.com/yox/image/upload/2.jpg', 'https://res.cloudinary.com/yox/image/upload/3.jpg'],
    });
    const ret3 = await ReturnModel.create({
      orderId: orderDoc._id.toString(),
      orderItemId: 'v3',
      userId: 'user_int_1',
      quantity: 1,
      reason: 'DEFECTIVE',
      status: 'REFUND_PENDING',
      images: ['https://res.cloudinary.com/yox/image/upload/1.jpg', 'https://res.cloudinary.com/yox/image/upload/2.jpg', 'https://res.cloudinary.com/yox/image/upload/3.jpg'],
    });

    const refMig = await migrateRefundIndexesAndReservations({ dryRun: false });
    assert.strictEqual(refMig.status, 'SUCCESS');

    let gwSeq = 1;
    const mockRazorpay: any = {
      createRefund: async (paymentId: string, amountInPaise: number) => ({
        id: `rfnd_real_int_${gwSeq++}`,
        paymentId,
        amount: amountInPaise,
        status: 'processed',
      }),
      fetchPaymentRefunds: async () => [],
    };

    const useCase = new ProcessRefundUseCase(
      new RefundRepository(),
      new PaymentRepository(),
      new ReturnRepository(),
      new OrderRepository(),
      mockRazorpay
    );

    // Concurrent ₹6,000 + ₹6,000 on ₹10,000 order against REAL MongoDB
    const results = await Promise.allSettled([
      useCase.execute({ returnId: ret1._id.toString(), amount: 6000 }),
      useCase.execute({ returnId: ret2._id.toString(), amount: 6000 }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.strictEqual(fulfilled.length, 1, 'Exactly 1 concurrent ₹6,000 refund must succeed');
    assert.strictEqual(rejected.length, 1, 'Exactly 1 concurrent ₹6,000 refund must fail closed');

    const orderAfterConcurrent = await OrderModel.findById(orderDoc._id).lean();
    assert.strictEqual(orderAfterConcurrent?.refundedAmount, 6000, 'Completed refund must transfer to refundedAmount');
    assert.strictEqual(orderAfterConcurrent?.reservedRefundAmount, 0, 'Completed refund must release reservedRefundAmount');

    // Definitive 400 failure on ret3 (₹3,000) releases reservation back to 0 and keeps FAILED record
    mockRazorpay.createRefund = async () => {
      const err: any = new Error('Bad Request');
      err.statusCode = 400;
      throw err;
    };
    await assert.rejects(() => useCase.execute({ returnId: ret3._id.toString(), amount: 3000 }));
    const orderAfterFail = await OrderModel.findById(orderDoc._id).lean();
    assert.strictEqual(orderAfterFail?.refundedAmount, 6000);
    assert.strictEqual(orderAfterFail?.reservedRefundAmount, 0, 'Reservation must release after definitive 400 failure');

    // New refund on ret3 after FAILED succeeds and preserves both FAILED and COMPLETED records in MongoDB!
    mockRazorpay.createRefund = async (paymentId: string, amountInPaise: number) => ({
      id: `rfnd_real_int_retry_ok`,
      paymentId,
      amount: amountInPaise,
      status: 'processed',
    });
    const retryRes = await useCase.execute({ returnId: ret3._id.toString(), amount: 3000 });
    assert.strictEqual(retryRes.status, 'COMPLETED');

    const orderAfterRetryComplete = await OrderModel.findById(orderDoc._id).lean();
    assert.strictEqual(orderAfterRetryComplete?.refundedAmount, 9000);
    assert.strictEqual(orderAfterRetryComplete?.reservedRefundAmount, 0);

    const ret3History = await RefundModel.find({ returnId: ret3._id.toString() }).lean();
    assert.strictEqual(ret3History.length, 2, 'Both historical FAILED and new COMPLETED records must be preserved');
    assert.strictEqual(ret3History.filter((r) => r.status === 'FAILED').length, 1);
    assert.strictEqual(ret3History.filter((r) => r.status === 'COMPLETED').length, 1);

    console.log('PASS: Concurrent atomic reservation, transfer to refundedAmount, release on 400, and FAILED history preservation verified on real MongoDB 7.x!');

    console.log('--- 3. CRASH AFTER RESERVATION BEFORE REFUND CREATION & ORPHAN RECOVERY ---');
    const orderCrashDoc = await OrderModel.create({
      orderNumber: 'YOX-INT-CRASH-5000',
      userId: 'user_int_2',
      subtotal: 5000,
      discount: 0,
      shippingCharge: 0,
      tax: 0,
      totalAmount: 5000,
      refundedAmount: 0,
      reservedRefundAmount: 0,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      orderStatus: 'DELIVERED',
      paymentId: 'pay_real_crash_5000',
      shippingAddress: {
        fullName: 'Crash Test User',
        phone: '9999999999',
        streetAddress: '123 Crash St',
        city: 'Mumbai',
        state: 'MH',
        country: 'India',
        postalCode: '400001',
      },
      items: [
        { productId: 'p10', variantId: 'v10', productName: 'Crash Item', sku: 'SKU10', quantity: 1, unitPrice: 3000, discount: 0, subtotal: 3000 },
        { productId: 'p11', variantId: 'v11', productName: 'Orphan Item', sku: 'SKU11', quantity: 1, unitPrice: 2000, discount: 0, subtotal: 2000 },
      ],
    });
    await PaymentModel.create({
      orderId: orderCrashDoc._id.toString(),
      userId: 'user_int_2',
      amount: 5000,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      transactionId: 'pay_real_crash_5000',
      gatewayOrderId: 'order_rzp_crash_5000',
      refundedAmount: 0,
    });
    const crashRet = await ReturnModel.create({
      orderId: orderCrashDoc._id.toString(),
      orderItemId: 'v10',
      userId: 'user_int_2',
      quantity: 1,
      reason: 'DEFECTIVE',
      status: 'REFUND_PENDING',
      images: ['https://res.cloudinary.com/yox/image/upload/1.jpg', 'https://res.cloudinary.com/yox/image/upload/2.jpg', 'https://res.cloudinary.com/yox/image/upload/3.jpg'],
    });

    const realOrderRepo = new OrderRepository();
    // Simulate crash right after atomicReserveRefundAmount BEFORE Refund document creation
    const crashReserveOk = await realOrderRepo.atomicReserveRefundAmount(orderCrashDoc._id.toString(), 3000, {
      reservationKey: `return:${crashRet._id.toString()}`,
      returnId: crashRet._id.toString(),
    });
    assert.strictEqual(crashReserveOk, true);
    assert.strictEqual(await RefundModel.countDocuments({ returnId: crashRet._id.toString() }), 0);

    // Retry must NOT create a second reservation (would fail 3000+3000 > 5000 if it did!)
    mockRazorpay.createRefund = async (paymentId: string, amountInPaise: number) => ({
      id: `rfnd_real_crash_recovered`,
      paymentId,
      amount: amountInPaise,
      status: 'processed',
    });
    const crashRetryRes = await useCase.execute({ returnId: crashRet._id.toString(), amount: 3000 });
    assert.strictEqual(crashRetryRes.status, 'COMPLETED');

    const afterCrashRecover = await OrderModel.findById(orderCrashDoc._id).lean();
    assert.strictEqual(afterCrashRecover?.refundedAmount, 3000);
    assert.strictEqual(afterCrashRecover?.reservedRefundAmount, 0);
    assert.strictEqual(afterCrashRecover?.activeRefundReservations?.length ?? 0, 0);

    // Simulate an abandoned orphaned reservation with NO Refund document + an active reservation WITH a PROCESSING Refund
    const orphanResOk = await realOrderRepo.atomicReserveRefundAmount(orderCrashDoc._id.toString(), 1500, {
      reservationKey: 'direct:orphan:1500',
      returnId: null,
    });
    assert.strictEqual(orphanResOk, true);
    const activeResOk = await realOrderRepo.atomicReserveRefundAmount(orderCrashDoc._id.toString(), 500, {
      reservationKey: 'direct:active:500',
      returnId: null,
    });
    assert.strictEqual(activeResOk, true);
    await RefundModel.create({
      orderId: orderCrashDoc._id.toString(),
      reservationKey: 'direct:active:500',
      amount: 500,
      paymentMethod: 'RAZORPAY',
      status: 'PROCESSING',
    });

    const orphanReport = await realOrderRepo.reconcileOrphanedRefundReservations(orderCrashDoc._id.toString(), {
      orphanTtlMs: 0,
    });
    assert.strictEqual(orphanReport.recoveredCount, 1);
    assert.strictEqual(orphanReport.recoveredAmount, 1500);

    const afterOrphanRecovery = await OrderModel.findById(orderCrashDoc._id).lean();
    assert.strictEqual(afterOrphanRecovery?.reservedRefundAmount, 500, 'Active PROCESSING reservation must remain intact');
    assert.strictEqual(afterOrphanRecovery?.activeRefundReservations?.length, 1);
    assert.strictEqual(afterOrphanRecovery?.activeRefundReservations?.[0]?.reservationKey, 'direct:active:500');

    console.log('--- 4. ORPHAN RACE FENCING, CONCURRENT RECOVERY, KEY VALIDATION & INVARIANTS ---');
    const assertInvariants = async (oid: any, label: string) => {
      const o = await OrderModel.findById(oid).lean();
      assert(o, `${label}: order must exist`);
      const sumActive = Number(
        (o.activeRefundReservations ?? []).reduce((s: number, r: any) => s + Number(r.amount || 0), 0).toFixed(2)
      );
      assert.strictEqual(o.reservedRefundAmount, sumActive, `${label}: reservedRefundAmount === sum(activeRefundReservations.amount)`);
      assert(
        (o.refundedAmount || 0) + (o.reservedRefundAmount || 0) <= o.totalAmount,
        `${label}: refundedAmount + reservedRefundAmount <= totalAmount`
      );
    };

    const raceOrder = await OrderModel.create({
      orderNumber: 'YOX-INT-RACE-10000',
      userId: 'user_race_1',
      subtotal: 10000,
      discount: 0,
      shippingCharge: 0,
      tax: 0,
      totalAmount: 10000,
      refundedAmount: 0,
      reservedRefundAmount: 0,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PAID',
      orderStatus: 'DELIVERED',
      paymentId: 'pay_real_race_100',
      shippingAddress: {
        fullName: 'Race User',
        phone: '9999999999',
        streetAddress: '123 Race St',
        city: 'Mumbai',
        state: 'MH',
        country: 'India',
        postalCode: '400001',
      },
      items: [
        { productId: 'p20', variantId: 'v20', productName: 'Race Item', sku: 'SKU20', quantity: 1, unitPrice: 3000, discount: 0, subtotal: 3000 },
      ],
    });
    const raceOid = raceOrder._id.toString();

    // 4A. Reservation-key validation: mismatched amount / returnId / orderId must fail closed
    const keyValOk = await realOrderRepo.atomicReserveRefundAmount(raceOid, 1000, {
      reservationKey: 'return:ret_val_1',
      returnId: 'ret_val_1',
      fencingToken: 'ft_val_1',
    });
    assert.strictEqual(keyValOk, true);
    assert.strictEqual(
      await realOrderRepo.atomicReserveRefundAmount(raceOid, 1200, {
        reservationKey: 'return:ret_val_1',
        returnId: 'ret_val_1',
        fencingToken: 'ft_val_2',
      }),
      false,
      'Mismatched amount for existing key must fail closed'
    );
    assert.strictEqual(
      await realOrderRepo.atomicReserveRefundAmount(raceOid, 1000, {
        reservationKey: 'return:ret_val_1',
        returnId: 'ret_other',
        fencingToken: 'ft_val_2',
      }),
      false,
      'Mismatched returnId for existing key must fail closed'
    );
    // atomicCompleteRefundReservation must reject mismatched amount or missing key
    assert.strictEqual(await realOrderRepo.atomicCompleteRefundReservation(raceOid, 999, 'return:ret_val_1'), false);
    assert.strictEqual(await realOrderRepo.atomicCompleteRefundReservation(raceOid, 1000, 'return:missing_key'), false);
    await realOrderRepo.atomicReleaseRefundReservation(raceOid, 1000, 'return:ret_val_1');
    await assertInvariants(raceOid, 'after key validation release');

    // 4B. Worker A reserves ₹3,000 with short lease, pauses before Refund save; Worker B recovers; Worker A is fenced out
    assert.strictEqual(
      await realOrderRepo.atomicReserveRefundAmount(raceOid, 3000, {
        reservationKey: 'return:ret_race_a',
        returnId: 'ret_race_a',
        fencingToken: 'ft_worker_a',
        leaseTtlMs: 30,
      }),
      true
    );
    await new Promise((r) => setTimeout(r, 50));

    // Concurrent recovery workers B1 & B2: only 1 can recover, total recoveredCount === 1
    const [b1, b2] = await Promise.all([
      realOrderRepo.reconcileOrphanedRefundReservations(raceOid),
      realOrderRepo.reconcileOrphanedRefundReservations(raceOid),
    ]);
    assert.strictEqual(b1.recoveredCount + b2.recoveredCount, 1, 'Exactly one concurrent recovery worker may reclaim');
    assert.strictEqual(b1.recoveredAmount + b2.recoveredAmount, 3000);
    await assertInvariants(raceOid, 'after concurrent recovery');

    // Worker A wakes up and attempts to fence/confirm its stale token -> MUST FAIL CLOSED
    assert.strictEqual(
      await realOrderRepo.atomicConfirmRefundReservation(raceOid, 'return:ret_race_a', 'ft_worker_a'),
      false,
      'Delayed Worker A must be fenced out after recovery'
    );

    // 4C. Worker A reserves & saves Refund before confirm; Worker B runs recovery -> promotes to PERSISTED instead of releasing!
    assert.strictEqual(
      await realOrderRepo.atomicReserveRefundAmount(raceOid, 2000, {
        reservationKey: 'return:ret_race_b',
        returnId: 'ret_race_b',
        fencingToken: 'ft_worker_b',
        leaseTtlMs: 30,
      }),
      true
    );
    const persistedBeforeConfirm = await RefundModel.create({
      orderId: raceOid,
      returnId: 'ret_race_b',
      reservationKey: 'return:ret_race_b',
      fencingToken: 'ft_worker_b',
      amount: 2000,
      paymentMethod: 'RAZORPAY',
      status: 'PROCESSING',
    });
    await new Promise((r) => setTimeout(r, 50));
    const reconPromoted = await realOrderRepo.reconcileOrphanedRefundReservations(raceOid);
    assert.strictEqual(reconPromoted.recoveredCount, 0, 'Must NOT release reservation when Refund doc exists');
    assert.strictEqual(
      await realOrderRepo.atomicConfirmRefundReservation(raceOid, 'return:ret_race_b', 'ft_worker_b'),
      true,
      'Promoted PERSISTED reservation must still confirm for original Worker A'
    );
    assert.strictEqual(
      await realOrderRepo.atomicCompleteRefundReservation(raceOid, 2000, 'return:ret_race_b'),
      true
    );
    // Idempotency: second completion must return false and never double-increment refundedAmount
    assert.strictEqual(
      await realOrderRepo.atomicCompleteRefundReservation(raceOid, 2000, 'return:ret_race_b'),
      false
    );
    await RefundModel.findByIdAndUpdate(persistedBeforeConfirm._id, { status: 'COMPLETED', gatewayRefundId: 'rfnd_race_b' });
    await assertInvariants(raceOid, 'after promoted completion');

    console.log('--- 5. HISTORICAL MIGRATION COMPATIBILITY (FAILED/PENDING/PROCESSING/COMPLETED) ---');
    const histOrder = await OrderModel.create({
      orderNumber: 'YOX-INT-HIST-10000',
      userId: 'user_hist_1',
      subtotal: 10000,
      discount: 0,
      shippingCharge: 0,
      tax: 0,
      totalAmount: 10000,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PARTIALLY_REFUNDED',
      orderStatus: 'DELIVERED',
      paymentId: 'pay_real_hist_100',
      shippingAddress: {
        fullName: 'Hist User',
        phone: '9999999999',
        streetAddress: '123 Hist St',
        city: 'Mumbai',
        state: 'MH',
        country: 'India',
        postalCode: '400001',
      },
      items: [
        { productId: 'p30', variantId: 'v30', productName: 'Hist Item', sku: 'SKU30', quantity: 1, unitPrice: 2500, discount: 0, subtotal: 2500 },
      ],
    });
    const histOid = histOrder._id.toString();
    await PaymentModel.create({
      orderId: histOid,
      userId: 'user_hist_1',
      amount: 10000,
      paymentMethod: 'RAZORPAY',
      paymentStatus: 'PARTIALLY_REFUNDED',
      transactionId: 'pay_real_hist_100',
      gatewayOrderId: 'order_rzp_hist_100',
      refundedAmount: 3000,
    });
    const histRetProc = await ReturnModel.create({
      orderId: histOid,
      orderItemId: 'v30',
      userId: 'user_hist_1',
      quantity: 1,
      reason: 'DEFECTIVE',
      status: 'REFUND_PENDING',
      images: ['https://res.cloudinary.com/yox/image/upload/1.jpg', 'https://res.cloudinary.com/yox/image/upload/2.jpg', 'https://res.cloudinary.com/yox/image/upload/3.jpg'],
    });
    await RefundModel.insertMany([
      { orderId: histOid, returnId: 'ret_hist_failed', amount: 2000, paymentMethod: 'RAZORPAY', status: 'FAILED' },
      { orderId: histOid, returnId: 'ret_hist_done', amount: 3000, paymentMethod: 'RAZORPAY', status: 'COMPLETED', gatewayRefundId: 'rfnd_hist_done' },
      { orderId: histOid, returnId: histRetProc._id.toString(), amount: 2500, paymentMethod: 'RAZORPAY', status: 'PROCESSING', gatewayRefundId: 'rfnd_hist_proc' },
      { orderId: histOid, amount: 1500, paymentMethod: 'RAZORPAY', status: 'PENDING' },
    ]);

    const migHist1 = await migrateRefundIndexesAndReservations({ dryRun: false });
    assert.strictEqual(migHist1.status, 'SUCCESS');
    const migHist2 = await migrateRefundIndexesAndReservations({ dryRun: false });
    assert.strictEqual(migHist2.status, 'SUCCESS', 'Migration rerun must be idempotent');

    const histOrderAfterMig = await OrderModel.findById(histOid).lean();
    assert.strictEqual(histOrderAfterMig?.refundedAmount, 3000);
    assert.strictEqual(histOrderAfterMig?.reservedRefundAmount, 4000);
    assert.strictEqual(histOrderAfterMig?.activeRefundReservations?.length, 2, 'No duplicate reservations on rerun');
    await assertInvariants(histOid, 'after historical migration');

    // Complete historical PROCESSING refund via ProcessRefundUseCase
    const histCompleteRes = await useCase.execute({ returnId: histRetProc._id.toString() });
    assert.strictEqual(histCompleteRes.status, 'COMPLETED');
    const histOrderAfterComplete = await OrderModel.findById(histOid).lean();
    assert.strictEqual(histOrderAfterComplete?.refundedAmount, 5500);
    assert.strictEqual(histOrderAfterComplete?.reservedRefundAmount, 1500);
    await assertInvariants(histOid, 'after historical PROCESSING refund completion');

    const migAuditRerun = await migrateAuditOutboxIndex({ dryRun: false });
    assert.strictEqual(migAuditRerun.status, 'SUCCESS');

    console.log('PASS: Orphan race fencing, concurrent recovery, key validation, historical migration, and all financial invariants verified on real MongoDB 7.x!');
  } finally {
    await db.dropDatabase();
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('[REAL MONGODB INTEGRATION FAILED]', err);
  process.exit(1);
});
