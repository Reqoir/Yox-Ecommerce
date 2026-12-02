/**
 * @file verify-sec520-backup-restore.ts
 * @description Real local MongoDB backup & isolated port 27018 restore integration test.
 * Never touches production or port 27017's yox_ecommerce database.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import mongoose from 'mongoose';
import { provisionBackupKey } from '../../infrastructure/backup/backup-crypto';
import { runEncryptedBackup } from '../../infrastructure/backup/backup-pipeline';
import { verifyIsolatedRestore } from '../../infrastructure/backup/restore-verifier';

const TEST_URI = 'mongodb://127.0.0.1:27017/yox_sec520_backup_test';
const DB_NAME = 'yox_sec520_backup_test';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yox_sec520_real_'));
  await mongoose.connect(TEST_URI, { autoIndex: false });
  const db = mongoose.connection.db!;
  await db.dropDatabase();

  try {
    // 1. Seed realistic collections & indexes
    await db.collection('orders').createIndex({ orderNumber: 1 }, { unique: true });
    await db.collection('orders').insertMany([
      { orderNumber: 'YOX-BK-1001', totalAmount: 5000, refundedAmount: 0, reservedRefundAmount: 0 },
      { orderNumber: 'YOX-BK-1002', totalAmount: 8000, refundedAmount: 2000, reservedRefundAmount: 0 },
    ]);
    await db.collection('refunds').createIndex(
      { returnId: 1 },
      { unique: true, partialFilterExpression: { returnId: { $type: 'string' }, status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] } } }
    );
    await db.collection('refunds').insertOne({
      orderId: 'YOX-BK-1002',
      returnId: 'ret_bk_1',
      amount: 2000,
      status: 'COMPLETED',
    });

    // 2. Provision ephemeral key & run real encrypted backup (mongodump --config + AES-256-GCM + HMAC manifest)
    const keyPath = path.join(root, 'keys', 'backup.key');
    provisionBackupKey(keyPath);
    const backupRoot = path.join(root, 'backups');

    const backupRes = await runEncryptedBackup({
      backupRoot,
      mongoUri: TEST_URI,
      dbName: DB_NAME,
      keyPath,
      db,
    });
    assert(fs.existsSync(backupRes.archivePath));
    assert(fs.existsSync(backupRes.manifestPath));

    // 3. Isolated restore & manifest verification on port 27018
    const scratchRoot = path.join(root, 'restore_scratch');
    const restoreRes = await verifyIsolatedRestore({
      archivePath: backupRes.archivePath,
      manifestPath: backupRes.manifestPath,
      keyPath,
      dbName: DB_NAME,
      scratchRoot,
      port: 27018,
    });
    assert.strictEqual(restoreRes.port, 27018);
    assert.strictEqual(restoreRes.verifiedCollections, 2);

    // 4. Tamper 1 byte of encrypted archive & verify isolated restore fails closed BEFORE launching mongod
    const tamperedBuf = fs.readFileSync(backupRes.archivePath);
    tamperedBuf[tamperedBuf.length - 25] ^= 0xff;
    fs.writeFileSync(backupRes.archivePath, tamperedBuf);
    await assert.rejects(
      () =>
        verifyIsolatedRestore({
          archivePath: backupRes.archivePath,
          manifestPath: backupRes.manifestPath,
          keyPath,
          dbName: DB_NAME,
          scratchRoot,
          port: 27018,
        }),
      /Ciphertext SHA-256 mismatch/
    );

    console.log('PASS: Real local MongoDB encrypted backup, isolated port 27018 restore, manifest/index check, and tamper rejection verified!');
  } finally {
    await db.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[SEC-520 REAL BACKUP/RESTORE FAILED]', err);
  process.exit(1);
});
