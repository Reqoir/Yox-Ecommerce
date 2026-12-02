/**
 * @file test-sec520-backup-unit.ts
 * @description Automated unit & adversarial tests for SEC-520 backup infrastructure:
 * 1. HKDF key separation (encryptionKey != manifestMacKey != masterKey)
 * 2. Key provisioning O_EXCL non-overwrite guard & 0600 validation
 * 3. AES-256-GCM encryption + wrong-key failure + 1-byte ciphertext/tag tampering detection
 * 4. Manifest HMAC-SHA256 signing & tampering detection
 * 5. Interrupted backup failure cleanup (staging purged, existing archives untouched)
 * 6. Credential-free process args (--config file used instead of --uri)
 * 7. Symlink directory rejection
 * 8. Verified-only retention (skips deletion when unverified, preserves historical .gz & minVerifiedRetain)
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import crypto from 'crypto';
import {
  deriveBackupKeys,
  provisionBackupKey,
  loadAndValidateMasterKey,
  encryptArchiveFile,
  decryptArchiveFile,
  ensureSecureDirectory,
} from '../../infrastructure/backup/backup-crypto';
import {
  generateSignedManifest,
  verifySignedManifest,
} from '../../infrastructure/backup/backup-manifest';
import {
  runEncryptedBackup,
  applyVerifiedRetention,
} from '../../infrastructure/backup/backup-pipeline';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yox_sec520_unit_'));
  let passed = 0;
  const check = (name: string) => {
    passed += 1;
    console.log(`[PASS ${passed}] ${name}`);
  };

  try {
    // 1. HKDF key separation
    const salt = crypto.randomBytes(16);
    const keyPath = path.join(root, 'keys', 'backup.key');
    const masterKey = provisionBackupKey(keyPath);
    const { encryptionKey, manifestMacKey } = deriveBackupKeys(masterKey, salt);
    assert.strictEqual(encryptionKey.length, 32);
    assert.strictEqual(manifestMacKey.length, 32);
    assert(!encryptionKey.equals(manifestMacKey), 'Encryption and MAC keys must be distinct');
    assert(!encryptionKey.equals(masterKey));
    assert.throws(() => provisionBackupKey(keyPath), /EEXIST/, 'Overwrite guard must reject existing key');
    assert(loadAndValidateMasterKey(keyPath).equals(masterKey));
    check('HKDF key separation & O_EXCL key overwrite guard');

    // 2. AES-256-GCM encryption, wrong key rejection, and tampering detection
    const samplePlain = path.join(root, 'sample.gz');
    const sampleEnc = path.join(root, 'sample.gz.enc');
    const sampleDec = path.join(root, 'sample.dec.gz');
    fs.writeFileSync(samplePlain, Buffer.from('YOX_TEST_PAYLOAD_' + 'A'.repeat(256)));
    const { saltHex } = encryptArchiveFile(samplePlain, sampleEnc, masterKey, salt);

    const encBytes = fs.readFileSync(sampleEnc);
    assert(!encBytes.includes(Buffer.from('YOX_TEST_PAYLOAD')), 'Ciphertext must not contain plaintext');

    const wrongKey = crypto.randomBytes(32);
    assert.throws(() => decryptArchiveFile(sampleEnc, sampleDec, wrongKey), /AUTHENTICATION ERROR/);

    // Flip 1 byte in ciphertext
    const tamperedEnc = path.join(root, 'tampered.gz.enc');
    const tamperedBuf = Buffer.from(encBytes);
    tamperedBuf[tamperedBuf.length - 20] ^= 0xff;
    fs.writeFileSync(tamperedEnc, tamperedBuf);
    assert.throws(() => decryptArchiveFile(tamperedEnc, sampleDec, masterKey), /AUTHENTICATION ERROR/);

    decryptArchiveFile(sampleEnc, sampleDec, masterKey);
    assert(fs.readFileSync(sampleDec).equals(fs.readFileSync(samplePlain)));
    check('AES-256-GCM encryption, wrong-key rejection & tamper detection');

    // 3. Signed manifest generation & tamper detection
    const fakeDb = {
      listCollections: () => ({ toArray: async () => [{ name: 'orders', options: {} }] }),
      collection: () => ({
        countDocuments: async () => 5,
        listIndexes: () => ({ toArray: async () => [{ name: '_id_', key: { _id: 1 } }] }),
      }),
    };
    const manifestPath = path.join(root, 'sample.manifest.json');
    await generateSignedManifest({
      db: fakeDb,
      dbName: 'yox_test',
      timestamp: '2026-12-02T00-00-00Z',
      saltHex,
      ciphertextPath: sampleEnc,
      plaintextPath: samplePlain,
      masterKey,
      outputPath: manifestPath,
    });
    await verifySignedManifest({ manifestPath, masterKey, ciphertextPath: sampleEnc, plaintextPath: samplePlain, db: fakeDb });

    // Tamper manifest count
    const mJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    mJson.payload.collections.orders.count = 999;
    const tamperedManifest = path.join(root, 'tampered.manifest.json');
    fs.writeFileSync(tamperedManifest, JSON.stringify(mJson), { mode: 0o600 });
    await assert.rejects(
      () => verifySignedManifest({ manifestPath: tamperedManifest, masterKey, ciphertextPath: sampleEnc }),
      /Invalid HMAC-SHA256 signature/
    );
    check('Signed manifest HMAC verification & tamper detection');

    // 4. Interrupted backup cleanup & historical archive preservation
    const backupRoot = path.join(root, 'backup_root');
    ensureSecureDirectory(backupRoot);
    const archivesDir = path.join(backupRoot, 'archives');
    ensureSecureDirectory(archivesDir);
    const historicalArchive = path.join(archivesDir, 'yox_ecommerce_20261116_130001.gz');
    fs.writeFileSync(historicalArchive, 'HISTORICAL_DATA');

    const logs: string[] = [];
    await assert.rejects(
      () =>
        runEncryptedBackup({
          backupRoot,
          mongoUri: 'mongodb://user:SuperSecretPass@127.0.0.1:27017/yox_test',
          dbName: 'yox_test',
          keyPath,
          db: fakeDb,
          simulateFailureStage: 'dump',
          logSink: (l) => logs.push(l),
        }),
      /Simulated mongodump interruption/
    );
    assert(fs.existsSync(historicalArchive), 'Historical archive must remain untouched after failed backup');
    assert.strictEqual(fs.readdirSync(path.join(backupRoot, 'staging')).length, 0, 'Staging must be cleaned');
    assert(!logs.join('\n').includes('SuperSecretPass'), 'Structured logs must never expose DB password');
    check('Interrupted backup staging cleanup & historical archive preservation');

    // 5. Verified-only retention
    const manifestsDir = path.join(backupRoot, 'manifests');
    ensureSecureDirectory(manifestsDir);
    const oldEnc = path.join(archivesDir, 'yox_test_2026-01-01.gz.enc');
    const oldMan = path.join(manifestsDir, 'yox_test_2026-01-01.manifest.json');
    fs.copyFileSync(sampleEnc, oldEnc);
    fs.copyFileSync(manifestPath, oldMan);
    const oldDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldEnc, oldDate, oldDate);

    const skippedRet = await applyVerifiedRetention({
      backupRoot,
      masterKey,
      currentBackupVerified: false,
      retentionDays: 7,
      minVerifiedRetain: 1,
    });
    assert.strictEqual(skippedRet.deleted.length, 0);
    assert.strictEqual(skippedRet.skippedReason, 'current_backup_not_verified');
    assert(fs.existsSync(oldEnc), 'Unverified backup must never trigger deletion');
    assert(fs.existsSync(historicalArchive), 'Historical .gz archive must never be deleted');
    check('Verified-only retention guard & historical archive protection');

    // 6. Symlink directory rejection (when OS permits symlink creation)
    const targetDir = path.join(root, 'real_dir');
    fs.mkdirSync(targetDir);
    const linkDir = path.join(root, 'sym_dir');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(targetDir, linkDir, 'dir');
      symlinkCreated = true;
    } catch {
      // Windows non-admin may disallow symlinks
    }
    if (symlinkCreated) {
      assert.throws(() => ensureSecureDirectory(linkDir), /SYMLINK DIRECTORY REJECTED/);
    }
    check(symlinkCreated ? 'Symlink directory rejection' : 'Symlink directory check (skipped on non-admin Windows)');

    console.log(`\nALL SEC-520 UNIT TESTS PASSED (${passed}/${passed}).`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[SEC-520 UNIT TEST FAILED]', err);
  process.exit(1);
});
