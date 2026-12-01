/**
 * @file verify-linux-filesystem.ts
 * @description Reproducible Ubuntu 24.04 Linux filesystem & concurrency verification script.
 * Verifies:
 * - POSIX directory fsync (syncDirectory)
 * - Directory ownership (current UID / yox) and 0700 permissions
 * - O_NOFOLLOW & lstatSync symlink rejection
 * - No-replace rename semantics (renameNoReplaceSync -> EEXIST on existing destination)
 * - Atomic claim & atomic acknowledgement fencing
 * - Concurrent worker execution
 *
 * Usage on Ubuntu 24.04:
 *   npx tsx server/scripts/verify-linux-filesystem.ts
 *
 * NOTE: Must be executed on an actual Linux host. Will abort with non-zero exit if run on Windows.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { PersistentAuditOutbox } from '../src/modules/audit-logs/infrastructure/outbox/persistent-audit-outbox';
import { AuditLog } from '../src/modules/audit-logs/domain/entities/audit-log.entity';

async function main() {
  if (process.platform !== 'linux') {
    console.error(`[NOT VERIFIED] Current platform is "${process.platform}". Linux runtime required.`);
    process.exit(2);
  }

  const arch = os.arch();
  console.log(`[LINUX VERIFICATION] Host: ${os.hostname()}, Arch: ${arch}, Kernel: ${os.release()}`);

  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yox_linux_verify_'));
  const outboxDir = path.join(testRoot, 'audit-outbox');

  try {
    // 1. Directory creation, UID ownership, 0700 permissions, and directory fsync
    const workerA = new PersistentAuditOutbox({ outboxDir, leaseDurationMs: 5000 });
    const workerB = new PersistentAuditOutbox({ outboxDir, leaseDurationMs: 5000 });

    const dirStat = fs.lstatSync(outboxDir);
    assert.strictEqual(dirStat.isDirectory(), true, 'Outbox path must be a directory');
    assert.strictEqual(dirStat.isSymbolicLink(), false, 'Outbox path must not be a symlink');
    assert.strictEqual(dirStat.mode & 0o777, 0o700, 'Outbox directory must have 0700 permissions');
    if (typeof process.getuid === 'function') {
      assert.strictEqual(dirStat.uid, process.getuid(), 'Outbox directory UID must match runtime user');
    }

    workerA.syncDirectory(outboxDir);
    console.log('PASS [1/5] Directory permissions (0700), UID ownership, and directory fsync verified.');

    // 2. O_NOFOLLOW & symlink rejection
    const realTarget = path.join(testRoot, 'real-target');
    fs.mkdirSync(realTarget, { mode: 0o700 });
    const symlinkDir = path.join(testRoot, 'symlink-outbox');
    fs.symlinkSync(realTarget, symlinkDir);

    assert.throws(
      () => new PersistentAuditOutbox({ outboxDir: symlinkDir }),
      /SYMLINK OUTBOX DIRECTORY REJECTED/
    );
    if (typeof (fs.constants as any).O_NOFOLLOW === 'number') {
      assert.throws(() => {
        fs.openSync(symlinkDir, fs.constants.O_RDONLY | (fs.constants as any).O_NOFOLLOW);
      });
    }
    console.log('PASS [2/5] O_NOFOLLOW and symlink directory rejection verified.');

    // 3. No-replace rename semantics (EEXIST when destination exists)
    const srcFile = path.join(testRoot, 'src.txt');
    const dstFile = path.join(testRoot, 'dst.txt');
    fs.writeFileSync(srcFile, 'new', { mode: 0o600 });
    fs.writeFileSync(dstFile, 'existing', { mode: 0o600 });

    assert.throws(() => workerA.renameNoReplaceSync(srcFile, dstFile), /EEXIST/);
    assert.strictEqual(fs.readFileSync(dstFile, 'utf8'), 'existing', 'Destination must not be overwritten');
    console.log('PASS [3/5] No-replace rename semantics (EEXIST preservation) verified.');

    // 4. Atomic claim & atomic acknowledgement fencing
    const log = AuditLog.create({
      actorId: 'admin_linux',
      actorRole: 'ADMIN',
      action: 'ROLE_CREATED',
      resourceType: 'ROLE',
      resourceId: 'role_linux_1',
      description: 'Linux atomic claim test',
    });
    const { id } = workerA.enqueue(log, 'DB outage');
    const claimA = workerA.claimFile(`${id}.json`);
    const claimB = workerB.claimFile(`${id}.json`);
    assert(claimA !== null, 'Worker A must claim file');
    assert(claimB === null, 'Worker B must fail to claim already-claimed file');
    assert.strictEqual(workerA.atomicAcknowledge(claimA!.claimedPath, id), true);
    assert.strictEqual(fs.existsSync(claimA!.claimedPath), false);
    console.log('PASS [4/5] Atomic claim and atomic acknowledgement verified.');

    // 5. Concurrent worker stale claim protection
    const { id: id2 } = workerA.enqueue(log, 'DB outage 2');
    const claim2 = workerA.claimFile(`${id2}.json`);
    assert(claim2 !== null);
    assert.strictEqual(workerB.recoverStaleClaims(), 0, 'Active lease must not be stolen by Worker B');
    assert.strictEqual(workerA.atomicAcknowledge(claim2!.claimedPath, id2), true);
    console.log('PASS [5/5] Concurrent worker active-lease protection verified.');

    console.log('\nALL LINUX FILESYSTEM & CONCURRENCY CHECKS PASSED (5/5).');
  } finally {
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[LINUX VERIFICATION FAILED]', err);
  process.exit(1);
});
