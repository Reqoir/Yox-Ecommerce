import fs from 'fs';
import path from 'path';
import os from 'os';
import { AuditLogService } from '../application/services/audit-log.service';
import {
  PersistentAuditOutbox,
  isProcessAlive,
  computeEventIdentityHash,
} from '../infrastructure/outbox/persistent-audit-outbox';
import { AuditLog } from '../domain/entities/audit-log.entity';

describe('PersistentAuditOutbox Durability, Concurrency & Lease Protection Tests', () => {
  let testOutboxDir: string;
  let mockRepo: any;

  beforeEach(() => {
    testOutboxDir = path.join(
      os.tmpdir(),
      `yox_audit_test_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
    );
    fs.mkdirSync(testOutboxDir, { recursive: true });

    mockRepo = {
      save: jest.fn().mockImplementation((log: AuditLog) => Promise.resolve(log)),
      findById: jest.fn(),
      find: jest.fn(),
    };
  });

  afterEach(() => {
    try {
      if (fs.existsSync(testOutboxDir)) {
        fs.rmSync(testOutboxDir, { recursive: true, force: true });
      }
    } catch {}
  });

  it('DURABILITY: should persist pending audit events across service destruction (PM2 restart simulation)', async () => {
    mockRepo.save.mockRejectedValue(new Error('MongoDB Connection Refused: ECONNREFUSED'));
    const worker1 = new AuditLogService(mockRepo, { outboxDir: testOutboxDir });

    const audit1 = await worker1.record({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_crash_test_001',
      description: 'Refund for order #YOX-101',
      metadata: { orderId: 'ord_101', amount: 5000 },
    });

    expect(audit1).not.toBeNull();
    expect((audit1 as any)._isOutboxQueued).toBe(true);
    expect(worker1.getOutboxCount()).toBe(1);

    worker1.stopOutboxTimer();

    // Worker 2 boots with same persistent storage
    const worker2 = new AuditLogService(mockRepo, { outboxDir: testOutboxDir });
    expect(worker2.getOutboxCount()).toBe(1);

    mockRepo.save.mockImplementation((log: AuditLog) => Promise.resolve(log));

    const flushResult = await worker2.flushOutbox();
    expect(flushResult.flushed).toBe(1);
    expect(flushResult.remaining).toBe(0);
    expect(worker2.getOutboxCount()).toBe(0);

    worker2.stopOutboxTimer();
  });

  it('PARTIAL WRITE PREVENTION: writeAllSync loops until all bytes are written to file descriptor', () => {
    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir });
    const targetFile = path.join(testOutboxDir, 'partial_write_test.tmp');
    const fd = fs.openSync(targetFile, 'w', 0o600);

    const testPayload = Buffer.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'utf8');

    // Spy on fs.writeSync to simulate partial writes: write 5 bytes at a time
    let callCount = 0;
    const realWriteSync = fs.writeSync;
    const writeSyncSpy = (jest.spyOn(fs, 'writeSync') as any).mockImplementation(
      (targetFd: any, buffer: any, offset: any, length: any, position: any) => {
        if (targetFd === fd) {
          callCount += 1;
          const chunk = Math.min(5, Number(length));
          return realWriteSync(targetFd, buffer, offset, chunk, position);
        }
        return realWriteSync(targetFd, buffer, offset, length, position);
      }
    );

    outbox.writeAllSync(fd, testPayload);
    fs.closeSync(fd);

    expect(callCount).toBeGreaterThan(1); // Proves writeAllSync looped until full buffer was written
    const writtenData = fs.readFileSync(targetFile, 'utf8');
    expect(writtenData).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');

    writeSyncSpy.mockRestore();
  });

  it('POSIX DIRECTORY SYNC: propagates structured error when directory open or fsync fails', () => {
    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir });

    // Mock process.platform to simulate POSIX/Linux without mutating fs.constants
    const originalPlatform = process.platform;
    const effectiveConsts = {
      O_RDONLY: fs.constants.O_RDONLY,
      O_NOFOLLOW:
        typeof (fs.constants as any).O_NOFOLLOW === 'number'
          ? (fs.constants as any).O_NOFOLLOW
          : 0o400000,
    };
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });

    try {
      // 1. Test directory open failure
      const openSyncSpy = jest.spyOn(fs, 'openSync').mockImplementationOnce(() => {
        const err: any = new Error('EACCES: permission denied, open directory');
        err.code = 'EACCES';
        throw err;
      });
      try {
        expect(() => outbox.syncDirectory(testOutboxDir, effectiveConsts)).toThrow(
          '[POSIX DIRECTORY OPEN FAILED]'
        );
      } finally {
        openSyncSpy.mockRestore();
      }

      // 2. Test directory fsync failure
      const openOkSpy = jest.spyOn(fs, 'openSync').mockReturnValueOnce(99 as any);
      const fsyncSyncSpy = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
        const err: any = new Error('EIO: i/o error, fsync directory');
        err.code = 'EIO';
        throw err;
      });
      const closeSpy = jest.spyOn(fs, 'closeSync').mockImplementationOnce(() => undefined);
      try {
        expect(() => outbox.syncDirectory(testOutboxDir, effectiveConsts)).toThrow(
          '[POSIX DIRECTORY FSYNC FAILED]'
        );
      } finally {
        openOkSpy.mockRestore();
        fsyncSyncSpy.mockRestore();
        closeSpy.mockRestore();
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    }
  });

  it('WORKER LEASE & HEARTBEAT: active worker claim is NOT stolen while lease is valid; recovers expired lease even if PID exists', () => {
    const currentPid = process.pid;
    expect(isProcessAlive(currentPid)).toBe(true);

    const outbox = new PersistentAuditOutbox({
      outboxDir: testOutboxDir,
      leaseDurationMs: 1000,
    });

    // Worker claims a file
    const sampleEntry = {
      id: 'audit_outbox_lease_001',
      enqueuedAt: Date.now(),
      retryCount: 0,
      auditLog: {
        actorId: 'admin_1',
        actorRole: 'ADMIN',
        action: 'ROLE_CREATED',
        resourceType: 'ROLE',
        resourceId: 'role_test',
        description: 'Test lease',
      },
      lastError: '',
    };
    const jsonPath = path.join(testOutboxDir, 'audit_outbox_lease_001.json');
    fs.writeFileSync(jsonPath, JSON.stringify(sampleEntry, null, 2), 'utf8');

    // Claim the file
    const claim = outbox.claimFile('audit_outbox_lease_001.json');
    expect(claim).not.toBeNull();
    expect(claim!.claimedPath).toContain('.processing.');

    // While lease is active (now < leaseExpiresAt), another worker running recovery does NOT steal
    const recoveredActive = outbox.recoverStaleClaims();
    expect(recoveredActive).toBe(0);

    // Renew lease test
    const renewed = outbox.renewLease(claim!.claimedPath, 5000);
    expect(renewed).not.toBeNull();
    expect(fs.existsSync(renewed!)).toBe(true);

    // Simulate an EXPIRED lease from an existing PID (e.g. heartbeat lost or PID reused)
    const expiredTimestamp = Date.now() - 10000; // Expired 10s ago (> 5s grace period)
    const expiredPath = path.join(
      testOutboxDir,
      `audit_outbox_expired_001.processing.w_other.${currentPid}.${expiredTimestamp}`
    );
    fs.writeFileSync(expiredPath, JSON.stringify(sampleEntry, null, 2), 'utf8');

    // Run recovery: Even though currentPid is alive, because lease expired > 5s ago, it is safely reclaimed!
    const recoveredExpired = outbox.recoverStaleClaims();
    expect(recoveredExpired).toBe(1);
    expect(fs.existsSync(path.join(testOutboxDir, 'audit_outbox_expired_001.json'))).toBe(true);
  });

  it('CRASH RECOVERY: abandoned claim from a DEAD process is safely reclaimed and flushed', async () => {
    const deadPid = 999999;
    expect(isProcessAlive(deadPid)).toBe(false);

    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir, staleTimeoutMs: 50 });

    const deadWorkerEntry = {
      id: 'audit_outbox_dead_worker_001',
      enqueuedAt: Date.now() - 5000,
      retryCount: 0,
      auditLog: {
        actorId: 'admin_sys',
        actorRole: 'ADMIN',
        action: 'STAFF_UPDATED',
        resourceType: 'USER',
        resourceId: 'staff_100',
        description: 'Staff update from dead worker',
      },
      lastError: 'Worker killed',
    };

    // Lock file from a confirmed dead worker where lease has passed
    const expiredLease = Date.now() - 1000;
    const processingPath = path.join(
      testOutboxDir,
      `audit_outbox_dead_worker_001.processing.w_dead.${deadPid}.${expiredLease}`
    );
    fs.writeFileSync(processingPath, JSON.stringify(deadWorkerEntry, null, 2), 'utf8');

    const recovered = outbox.recoverStaleClaims();
    expect(recovered).toBe(1);

    const targetJson = path.join(testOutboxDir, 'audit_outbox_dead_worker_001.json');
    expect(fs.existsSync(targetJson)).toBe(true);

    const service = new AuditLogService(mockRepo, { outboxDir: testOutboxDir });
    const flushRes = await service.flushOutbox();
    expect(flushRes.flushed).toBe(1);

    service.stopOutboxTimer();
  });

  it('STORAGE FAILURE INJECTION: handles disk write error (ENOSPC simulation) cleanly without crashing caller', async () => {
    const service = new AuditLogService(mockRepo, { outboxDir: testOutboxDir });
    mockRepo.save.mockRejectedValueOnce(new Error('MongoDB Outage'));

    const realOpenSync = fs.openSync;
    const openSyncSpy = jest.spyOn(fs, 'openSync').mockImplementation((filePath: any, flags: any, mode: any) => {
      if (typeof filePath === 'string' && filePath.includes('.tmp.')) {
        const err: any = new Error('ENOSPC: no space left on device, write');
        err.code = 'ENOSPC';
        throw err;
      }
      return realOpenSync(filePath, flags, mode);
    });

    const record = await service.record({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_disk_full',
      description: 'Critical refund under disk failure',
    });

    expect(record).not.toBeNull();
    expect((record as any)._storageFailed).toBe(true);
    expect((record as any)._isOutboxQueued).toBe(false);

    openSyncSpy.mockRestore();
    service.stopOutboxTimer();
  });

  it('TEMPORARY FILE HYGIENE: cleans up orphaned .tmp files older than max age', () => {
    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir });

    const orphanedTmp = path.join(testOutboxDir, '.audit_outbox_orphan.tmp.123.abcd');
    fs.writeFileSync(orphanedTmp, 'partial write', 'utf8');

    const tenMinutesAgo = new Date(Date.now() - 600000);
    fs.utimesSync(orphanedTmp, tenMinutesAgo, tenMinutesAgo);

    expect(fs.existsSync(orphanedTmp)).toBe(true);

    const cleaned = outbox.cleanupOrphanedTempFiles(300000);
    expect(cleaned).toBe(1);
    expect(fs.existsSync(orphanedTmp)).toBe(false);
  });

  it('IMMUTABLE IDENTITY HASH: computes deterministic payload hash for deduplication', () => {
    const hash1 = computeEventIdentityHash({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_101',
      actorId: 'admin_1',
      description: 'Refund 101',
    });

    const hash2 = computeEventIdentityHash({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_101',
      actorId: 'admin_1',
      description: 'Refund 101',
    });

    const hashDifferent = computeEventIdentityHash({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_102', // Different ID
      actorId: 'admin_1',
      description: 'Refund 101',
    });

    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hashDifferent);
    expect(hash1.length).toBe(64);
  });

  it('TWO WORKERS SIMULTANEOUS CLAIMS: only one worker can claim a queued event', () => {
    const workerA = new PersistentAuditOutbox({ outboxDir: testOutboxDir });
    const workerB = new PersistentAuditOutbox({ outboxDir: testOutboxDir });

    expect(workerA.workerId).not.toBe(workerB.workerId);

    const log = AuditLog.create({
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'ROLE_UPDATED',
      resourceType: 'ROLE',
      resourceId: 'role_1',
      description: 'Concurrent claim test',
    });
    workerA.enqueue(log, 'DB down');

    const files = fs.readdirSync(testOutboxDir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBe(1);

    const claimA = workerA.claimFile(files[0]);
    const claimB = workerB.claimFile(files[0]);

    expect(claimA).not.toBeNull();
    expect(claimB).toBeNull();
    expect(workerA.verifyOwnership(claimA!.claimedPath)).toBe(true);
    expect(workerB.verifyOwnership(claimA!.claimedPath)).toBe(false);
  });

  it('PAUSED WORKER OWNERSHIP LOSS: worker that loses ownership before save or before delete cannot complete or acknowledge event', async () => {
    const workerA = new PersistentAuditOutbox({ outboxDir: testOutboxDir, leaseDurationMs: 5000 });
    const workerB = new PersistentAuditOutbox({ outboxDir: testOutboxDir, leaseDurationMs: 5000 });

    const log = AuditLog.create({
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_paused_001',
      description: 'Paused worker ownership loss test',
    });
    const { id } = workerA.enqueue(log, 'DB down');

    // Scenario 1: Worker A loses ownership BEFORE auditLogRepo.save()
    jest.spyOn(workerA, 'renewLease').mockImplementationOnce(() => null);
    const resBeforeSave = await workerA.flush(mockRepo);
    expect(resBeforeSave.flushed).toBe(0);
    expect(mockRepo.save).not.toHaveBeenCalled();

    // Reclaim the file back to .json as Worker B would after lease expiry
    const processingFiles = fs.readdirSync(testOutboxDir).filter((f) => f.includes('.processing.'));
    expect(processingFiles.length).toBe(1);
    fs.renameSync(path.join(testOutboxDir, processingFiles[0]), path.join(testOutboxDir, `${id}.json`));

    // Scenario 2: Worker A pauses during repo.save() and loses ownership before acknowledging/deleting
    mockRepo.save.mockImplementationOnce(async (savedLog: AuditLog) => {
      // Simulate lease expiry & Worker B reclaiming the file while Worker A was paused inside DB call
      const activeFiles = fs.readdirSync(testOutboxDir).filter((f) => f.includes('.processing.'));
      for (const f of activeFiles) {
        fs.renameSync(path.join(testOutboxDir, f), path.join(testOutboxDir, `${id}.json`));
      }
      return savedLog;
    });

    const resDuringSave = await workerA.flush(mockRepo);
    // Worker A MUST NOT increment flushed or unlink the file since it lost ownership!
    expect(resDuringSave.flushed).toBe(0);
    expect(fs.existsSync(path.join(testOutboxDir, `${id}.json`))).toBe(true);

    // Worker B now cleanly flushes the event
    const resWorkerB = await workerB.flush(mockRepo);
    expect(resWorkerB.flushed).toBe(1);
    expect(resWorkerB.remaining).toBe(0);
  });

  it('EXTERNAL PERSISTENT DIRECTORY: survives simulated application-directory replacement', async () => {
    // External persistent directory outside any application deployment folder
    const externalOutboxDir = path.join(
      os.tmpdir(),
      `var_lib_yox_outbox_sim_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    );
    const appDirV1 = path.join(os.tmpdir(), `yox_app_v1_${Date.now()}`);
    const appDirV2 = path.join(os.tmpdir(), `yox_app_v2_${Date.now()}`);
    fs.mkdirSync(appDirV1, { recursive: true });
    fs.mkdirSync(appDirV2, { recursive: true });

    try {
      // Release v1 writes pending & dead-letter entries using external AUDIT_OUTBOX_DIR
      mockRepo.save.mockRejectedValue(new Error('MongoDB Maintenance'));
      const serviceV1 = new AuditLogService(mockRepo, {
        outboxDir: externalOutboxDir,
        maxRetries: 1,
      });

      await serviceV1.record({
        action: 'SECURITY_SETTINGS_UPDATED',
        resourceType: 'SETTINGS',
        resourceId: 'sec_001',
        description: 'Pending event across deploy',
      });
      serviceV1.stopOutboxTimer();

      // Simulate replacing application deployment directory v1 -> v2 (delete v1 entirely)
      fs.rmSync(appDirV1, { recursive: true, force: true });
      expect(fs.existsSync(appDirV1)).toBe(false);

      // Release v2 boots pointing to the same external outbox directory
      mockRepo.save.mockImplementation((log: AuditLog) => Promise.resolve(log));
      const serviceV2 = new AuditLogService(mockRepo, {
        outboxDir: externalOutboxDir,
      });

      expect(serviceV2.getOutboxCount()).toBe(1);
      const flushResult = await serviceV2.flushOutbox();
      expect(flushResult.flushed).toBe(1);
      expect(flushResult.remaining).toBe(0);
      serviceV2.stopOutboxTimer();
    } finally {
      if (fs.existsSync(externalOutboxDir)) fs.rmSync(externalOutboxDir, { recursive: true, force: true });
      if (fs.existsSync(appDirV1)) fs.rmSync(appDirV1, { recursive: true, force: true });
      if (fs.existsSync(appDirV2)) fs.rmSync(appDirV2, { recursive: true, force: true });
    }
  });

  it('PATH VALIDATION & SYMLINK REJECTION: rejects empty/null-byte paths and symlinked outbox directories', () => {
    expect(() => new PersistentAuditOutbox({ outboxDir: '' })).toThrow('[INVALID OUTBOX PATH]');
    expect(() => new PersistentAuditOutbox({ outboxDir: 'bad\0path' })).toThrow('[INVALID OUTBOX PATH]');

    const realLstatSync = fs.lstatSync;
    const lstatSpy = jest.spyOn(fs, 'lstatSync').mockImplementation((p: any) => {
      if (String(p) === path.resolve(testOutboxDir)) {
        return { isSymbolicLink: () => true, isDirectory: () => true } as any;
      }
      return realLstatSync(p);
    });

    expect(() => new PersistentAuditOutbox({ outboxDir: testOutboxDir })).toThrow(
      '[SECURITY: SYMLINK OUTBOX DIRECTORY REJECTED]'
    );
    lstatSpy.mockRestore();
  });

  it('ATOMIC ACKNOWLEDGE FENCE: atomicAcknowledge fails safely if another worker already reclaimed the file', () => {
    const workerA = new PersistentAuditOutbox({ outboxDir: testOutboxDir, leaseDurationMs: 5000 });
    const workerB = new PersistentAuditOutbox({ outboxDir: testOutboxDir, leaseDurationMs: 5000 });

    const log = AuditLog.create({
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'ROLE_CREATED',
      resourceType: 'ROLE',
      resourceId: 'role_fence',
      description: 'Fence test',
    });
    const { id } = workerA.enqueue(log, 'DB down');
    const claimA = workerA.claimFile(`${id}.json`);
    expect(claimA).not.toBeNull();

    // Simulate Worker B reclaiming the file after expiry
    fs.renameSync(claimA!.claimedPath, path.join(testOutboxDir, `${id}.json`));
    const claimB = workerB.claimFile(`${id}.json`);
    expect(claimB).not.toBeNull();

    // Worker A attempts atomicAcknowledge on its stale claimedPath -> MUST return false and NOT touch Worker B's claim!
    expect(workerA.atomicAcknowledge(claimA!.claimedPath, id)).toBe(false);
    expect(fs.existsSync(claimB!.claimedPath)).toBe(true);
  });

  it('NO-REPLACE RECOVERY FAILURE WINDOWS: handles crash between link/unlink, existing destination, missing source, permissions, and symlink source', () => {
    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir, leaseDurationMs: 1000 });
    const expiredLease = Date.now() - 10000;
    const deadPid = 999999;

    const samplePayload = JSON.stringify({
      id: 'audit_outbox_win_1',
      enqueuedAt: Date.now(),
      retryCount: 0,
      auditLog: {
        actorId: 'admin_1',
        actorRole: 'ADMIN',
        action: 'ROLE_CREATED',
        resourceType: 'ROLE',
        resourceId: 'role_1',
        description: 'Window test',
      },
      lastError: '',
    });

    // 1. Existing destination collision: destination is preserved and NOT overwritten
    const src1 = path.join(testOutboxDir, `audit_outbox_win_1.processing.w_dead.${deadPid}.${expiredLease}`);
    const dst1 = path.join(testOutboxDir, 'audit_outbox_win_1.json');
    fs.writeFileSync(src1, samplePayload, 'utf8');
    fs.writeFileSync(dst1, '{"preserved":true}', 'utf8');

    const rec1 = outbox.recoverStaleClaims();
    expect(rec1).toBe(0);
    expect(fs.readFileSync(dst1, 'utf8')).toBe('{"preserved":true}');
    fs.unlinkSync(src1);
    fs.unlinkSync(dst1);

    // 2. POSIX crash between linkSync and unlinkSync (same inode hardlink): cleans up duplicate hardlink without losing dst
    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'linux' });
    const src2 = path.join(testOutboxDir, `audit_outbox_win_2.processing.w_dead.${deadPid}.${expiredLease}`);
    const dst2 = path.join(testOutboxDir, 'audit_outbox_win_2.json');
    fs.writeFileSync(src2, samplePayload, 'utf8');
    fs.writeFileSync(dst2, samplePayload, 'utf8');

    const realLstat = fs.lstatSync;
    const lstatSpy = jest.spyOn(fs, 'lstatSync').mockImplementation((p: any) => {
      const s = realLstat(p);
      if (String(p) === src2 || String(p) === dst2) {
        return Object.assign(Object.create(Object.getPrototypeOf(s)), s, {
          ino: 123456,
          isSymbolicLink: () => false,
          isFile: () => true,
        });
      }
      return s;
    });
    const linkSpy = jest.spyOn(fs, 'linkSync').mockImplementationOnce(() => {
      const err: any = new Error('EEXIST');
      err.code = 'EEXIST';
      throw err;
    });

    outbox.recoverStaleClaims();
    expect(fs.existsSync(dst2)).toBe(true);
    expect(fs.existsSync(src2)).toBe(false); // Duplicate hardlink cleaned up!

    lstatSpy.mockRestore();
    linkSpy.mockRestore();

    // 3. Permission failure (EACCES) during linkSync / unlinkSync does not falsely increment recovered
    const src3 = path.join(testOutboxDir, `audit_outbox_win_3.processing.w_dead.${deadPid}.${expiredLease}`);
    fs.writeFileSync(src3, samplePayload, 'utf8');
    const eaccesSpy = jest.spyOn(fs, 'linkSync').mockImplementationOnce(() => {
      const err: any = new Error('EACCES: permission denied');
      err.code = 'EACCES';
      throw err;
    });
    expect(outbox.recoverStaleClaims()).toBe(0);
    eaccesSpy.mockRestore();

    // 4. Symlink source ignored safely
    const symlinkSpy = jest.spyOn(fs, 'lstatSync').mockImplementation((p: any) => {
      if (String(p) === src3) {
        return { isSymbolicLink: () => true, isFile: () => false } as any;
      }
      return realLstat(p);
    });
    expect(outbox.recoverStaleClaims()).toBe(0);
    symlinkSpy.mockRestore();

    Object.defineProperty(process, 'platform', { value: originalPlatform });
  });

  it('POSIX O_NOFOLLOW: fails closed when O_NOFOLLOW is unavailable, rejects symlink ELOOP, and opens normal directory with O_RDONLY | O_NOFOLLOW', () => {
    const outbox = new PersistentAuditOutbox({ outboxDir: testOutboxDir });
    const originalPlatform = process.platform;
    const realOrSimNoFollow =
      typeof (fs.constants as any).O_NOFOLLOW === 'number'
        ? (fs.constants as any).O_NOFOLLOW
        : 0o400000;

    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });

    try {
      // 1. Missing or invalid O_NOFOLLOW -> helper and syncDirectory fail closed and NEVER fall back to plain O_RDONLY
      for (const badFlag of [undefined, 0, -1, Number.NaN, null]) {
        expect(() =>
          PersistentAuditOutbox.requirePosixNoFollowFlag(testOutboxDir, badFlag)
        ).toThrow(/O_NOFOLLOW UNAVAILABLE/);
      }

      const openSpy = jest.spyOn(fs, 'openSync');
      try {
        expect(() =>
          outbox.syncDirectory(testOutboxDir, {
            O_RDONLY: fs.constants.O_RDONLY,
            O_NOFOLLOW: undefined,
          })
        ).toThrow(/O_NOFOLLOW UNAVAILABLE/);
        expect(() =>
          outbox.syncDirectory(testOutboxDir, {
            O_RDONLY: fs.constants.O_RDONLY,
            O_NOFOLLOW: 0,
          })
        ).toThrow(/O_NOFOLLOW UNAVAILABLE/);
        expect(openSpy).not.toHaveBeenCalled();
      } finally {
        openSpy.mockRestore();
      }

      // 2. Symlink substitution (ELOOP) -> must fail closed and preserve ELOOP code
      const effectiveConsts = {
        O_RDONLY: fs.constants.O_RDONLY,
        O_NOFOLLOW: realOrSimNoFollow,
      };
      const eloopSpy = jest.spyOn(fs, 'openSync').mockImplementationOnce(() => {
        const err: any = new Error('ELOOP: too many symbolic links encountered');
        err.code = 'ELOOP';
        throw err;
      });
      try {
        let caught: any = null;
        try {
          outbox.syncDirectory(testOutboxDir, effectiveConsts);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        expect(caught?.message).toMatch(/POSIX DIRECTORY OPEN FAILED/);
        expect(caught?.code).toBe('ELOOP');
      } finally {
        eloopSpy.mockRestore();
      }

      // 3. Normal POSIX directory opening -> passes O_RDONLY | O_NOFOLLOW and calls fsyncSync + closeSync
      const openOkSpy = jest.spyOn(fs, 'openSync').mockReturnValueOnce(42 as any);
      const fsyncSpy = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => undefined);
      const closeSpy = jest.spyOn(fs, 'closeSync').mockImplementationOnce(() => undefined);
      try {
        outbox.syncDirectory(testOutboxDir, effectiveConsts);
        expect(openOkSpy).toHaveBeenCalledWith(
          testOutboxDir,
          fs.constants.O_RDONLY | realOrSimNoFollow
        );
        expect(fsyncSpy).toHaveBeenCalledWith(42);
        expect(closeSpy).toHaveBeenCalledWith(42);
      } finally {
        openOkSpy.mockRestore();
        fsyncSpy.mockRestore();
        closeSpy.mockRestore();
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
    }
  });
});
