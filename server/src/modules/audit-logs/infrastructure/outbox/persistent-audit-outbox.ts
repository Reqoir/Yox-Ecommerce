/**
 * @file persistent-audit-outbox.ts
 * @layer Infrastructure › Outbox
 * @description Bank-grade durable disk-backed audit outbox journal.
 * Features:
 * - Atomic write-to-temp with full write guarantee and fsync.
 * - Strict POSIX parent directory synchronization with fail-closed error propagation.
 * - Explicit Windows platform-constrained separation.
 * - Worker ownership token and lease/heartbeat mechanism (immune to PID reuse).
 * - Stale claim reclamation for crashed or abandoned workers.
 * - MongoDB duplicate-key error idempotency with immutable identity verification.
 * - Bounded retries with dead-letter queue isolation.
 * - Automatic cleanup of orphaned temporary files.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { IAuditLogRepository } from '../../domain/repositories/audit-log.repository.interface';
import { AuditLog } from '../../domain/entities/audit-log.entity';
import { AuditLogModel } from '../models/audit-log.model';

export interface SerializedAuditOutboxEntry {
  id: string;
  enqueuedAt: number;
  retryCount: number;
  payloadHash?: string;
  auditLog: {
    id?: string;
    actorId: string;
    actorRole: string;
    actorName?: string | null;
    actorEmail?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    description: string;
    metadata?: Record<string, any> | null;
    outboxEventId?: string;
    before?: Record<string, any> | null;
    after?: Record<string, any> | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    createdAt?: string | Date;
    updatedAt?: string | Date;
  };
  lastError: string;
}

export interface PersistentOutboxOptions {
  outboxDir?: string;
  maxRetries?: number;
  staleTimeoutMs?: number;
  leaseDurationMs?: number;
}

/**
 * Computes a deterministic SHA-256 hash of immutable audit event identity fields.
 */
export function computeEventIdentityHash(data: {
  action: string;
  resourceType: string;
  resourceId: string;
  actorId: string;
  description: string;
}): string {
  const normalized = `${data.action}|${data.resourceType}|${data.resourceId}|${data.actorId}|${data.description}`;
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Checks if a given process ID is actively running on the local host.
 * Uses POSIX / Windows signal 0 which does not affect the target process.
 */
export function isProcessAlive(pid: number): boolean {
  if (!pid || isNaN(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM means the process exists but is owned by a different user; it is still alive!
    return err.code === 'EPERM';
  }
}

export class PersistentAuditOutbox {
  private readonly outboxDir: string;
  private readonly deadLetterDir: string;
  private readonly maxRetries: number;
  private readonly staleTimeoutMs: number;
  private readonly leaseDurationMs: number;
  public readonly workerId: string;

  constructor(options?: PersistentOutboxOptions) {
    const defaultDir =
      process.platform !== 'win32' && process.env.NODE_ENV === 'production'
        ? '/var/lib/yox/audit-outbox'
        : path.resolve(process.cwd(), 'data', 'audit-outbox');
    const rawDir = options?.outboxDir ?? process.env.AUDIT_OUTBOX_DIR ?? defaultDir;
    if (typeof rawDir !== 'string' || rawDir.trim().length === 0 || rawDir.includes('\0')) {
      throw new Error('[INVALID OUTBOX PATH] Audit outbox directory path is empty or contains invalid characters.');
    }
    this.outboxDir = path.resolve(rawDir.trim());
    this.deadLetterDir = path.join(this.outboxDir, 'dead-letter');
    this.maxRetries = options?.maxRetries ?? 5;
    this.staleTimeoutMs = options?.staleTimeoutMs ?? 60000;
    this.leaseDurationMs = options?.leaseDurationMs ?? 30000;
    this.workerId = `w_${crypto.randomBytes(6).toString('hex')}`;

    this.ensureDirectories();
    this.cleanupOrphanedTempFiles();
  }

  public getOutboxDirectory(): string {
    return this.outboxDir;
  }

  public getDeadLetterDirectory(): string {
    return this.deadLetterDir;
  }

  private validateDirectorySecurity(dirPath: string): void {
    const lstat = fs.lstatSync(dirPath);
    if (lstat.isSymbolicLink()) {
      throw new Error(`[SECURITY: SYMLINK OUTBOX DIRECTORY REJECTED] Path [${dirPath}] is a symbolic link.`);
    }
    if (!lstat.isDirectory()) {
      throw new Error(`[STORAGE ERROR: OUTBOX PATH IS NOT A DIRECTORY] Path [${dirPath}] is not a directory.`);
    }
    if (process.platform !== 'win32') {
      if (typeof process.getuid === 'function' && lstat.uid !== process.getuid()) {
        throw new Error(
          `[SECURITY: OUTBOX DIRECTORY OWNERSHIP MISMATCH] Directory [${dirPath}] is owned by UID ${lstat.uid}, expected UID ${process.getuid()}.`
        );
      }
      if ((lstat.mode & 0o077) !== 0) {
        fs.chmodSync(dirPath, 0o700);
      }
    }
  }

  public ensureDirectories(): void {
    if (!fs.existsSync(this.outboxDir)) {
      fs.mkdirSync(this.outboxDir, { recursive: true, mode: 0o700 });
    }
    this.validateDirectorySecurity(this.outboxDir);

    if (!fs.existsSync(this.deadLetterDir)) {
      fs.mkdirSync(this.deadLetterDir, { recursive: true, mode: 0o700 });
    }
    this.validateDirectorySecurity(this.deadLetterDir);
  }

  /**
   * Writes the entirety of a buffer to a file descriptor, safely handling partial writes.
   */
  public writeAllSync(fd: number, buffer: Buffer): void {
    let bytesWritten = 0;
    while (bytesWritten < buffer.length) {
      const written = fs.writeSync(
        fd,
        buffer,
        bytesWritten,
        buffer.length - bytesWritten,
        null
      );
      if (written === 0) {
        throw new Error(
          `[STORAGE WRITE STALLED] 0 bytes written to file descriptor. ${buffer.length - bytesWritten} bytes remaining.`
        );
      }
      bytesWritten += written;
    }
  }

  /**
   * Validates that POSIX O_NOFOLLOW is available before opening a directory descriptor.
   * Uses rest parameters so an explicit `undefined` argument never silently falls back
   * to `fs.constants.O_NOFOLLOW` on Linux/POSIX hosts.
   */
  public static requirePosixNoFollowFlag(
    dirPath: string,
    ...rest: [noFollowFlag?: unknown]
  ): number {
    const noFollowFlag =
      rest.length > 0 ? rest[0] : (fs.constants as any).O_NOFOLLOW;
    if (typeof noFollowFlag !== 'number' || !Number.isFinite(noFollowFlag) || noFollowFlag <= 0) {
      throw new Error(
        `[POSIX SECURITY FAILURE: O_NOFOLLOW UNAVAILABLE] Cannot safely open directory [${dirPath}] without O_NOFOLLOW symlink protection.`
      );
    }
    return noFollowFlag;
  }

  /**
   * Synchronizes directory metadata to disk on Linux/POSIX filesystems.
   * On POSIX systems, directory open or fsync failures propagate structured errors.
   * On Windows, directory descriptors cannot be opened or fsynced via Win32; this is
   * explicitly handled as a platform constraint without throwing.
   */
  public syncDirectory(
    dirPath: string,
    fsConstantsOverride: { O_RDONLY: number; O_NOFOLLOW?: number } = fs.constants
  ): void {
    if (process.platform === 'win32') {
      // Platform constraint: Win32 does not support opening or fsyncing directory descriptors.
      return;
    }

    const noFollowFlag = PersistentAuditOutbox.requirePosixNoFollowFlag(
      dirPath,
      fsConstantsOverride.O_NOFOLLOW
    );

    let dirFd: number | null = null;
    try {
      dirFd = fs.openSync(dirPath, fsConstantsOverride.O_RDONLY | noFollowFlag);
    } catch (openErr: any) {
      const err = new Error(
        `[POSIX DIRECTORY OPEN FAILED] Failed to open directory descriptor for sync on [${dirPath}]: ${openErr?.message}`
      );
      (err as any).code = openErr?.code;
      (err as any).cause = openErr;
      throw err;
    }

    try {
      fs.fsyncSync(dirFd);
    } catch (fsyncErr: any) {
      const err = new Error(
        `[POSIX DIRECTORY FSYNC FAILED] Failed to fsync directory descriptor on [${dirPath}]: ${fsyncErr?.message}`
      );
      (err as any).code = fsyncErr?.code;
      (err as any).cause = fsyncErr;
      throw err;
    } finally {
      if (dirFd !== null) {
        try {
          fs.closeSync(dirFd);
        } catch {}
      }
    }
  }

  /**
   * Cleans up orphaned temporary files leftover from aborted writes or hard crashes.
   */
  public cleanupOrphanedTempFiles(maxAgeMs: number = 300000): number {
    let cleaned = 0;
    try {
      if (!fs.existsSync(this.outboxDir)) return 0;
      const files = fs.readdirSync(this.outboxDir);
      const now = Date.now();

      for (const file of files) {
        if (file.startsWith('.') && file.includes('.tmp.')) {
          const filePath = path.join(this.outboxDir, file);
          try {
            const stats = fs.statSync(filePath);
            if (now - stats.mtimeMs > maxAgeMs) {
              fs.unlinkSync(filePath);
              cleaned += 1;
            }
          } catch {}
        }
      }
    } catch {}
    return cleaned;
  }

  /**
   * Enqueues an audit event to durable disk journal.
   * Atomicity guarantees:
   * 1. Writes full payload buffer to hidden temp file (.tmp.<pid>.<random>) with 0600 mode.
   * 2. Loops on writeSync to guarantee zero partial writes.
   * 3. Calls fsyncSync to physically write file payload to drive storage.
   * 4. Reliably closes file descriptor in finally block.
   * 5. Atomically renames temp file to target <id>.json.
   * 6. Calls directory fsync on POSIX platforms; if sync fails, cleans up and fails closed.
   */
  public enqueue(auditLog: AuditLog, errorReason: string): { id: string } {
    this.ensureDirectories();

    const id = `audit_outbox_${Date.now()}_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    const logData = auditLog.toJSON() as any;

    const existingMeta = logData.metadata || {};
    const metadataWithOutboxId = {
      ...existingMeta,
      outboxEventId: id,
    };

    const payloadHash = computeEventIdentityHash({
      action: logData.action,
      resourceType: logData.resourceType,
      resourceId: logData.resourceId,
      actorId: logData.actorId,
      description: logData.description,
    });

    const entry: SerializedAuditOutboxEntry = {
      id,
      enqueuedAt: Date.now(),
      retryCount: 0,
      payloadHash,
      auditLog: {
        id: logData.id,
        actorId: logData.actorId,
        actorRole: logData.actorRole,
        actorName: logData.actorName || null,
        actorEmail: logData.actorEmail || null,
        action: logData.action,
        resourceType: logData.resourceType,
        resourceId: logData.resourceId,
        description: logData.description,
        metadata: metadataWithOutboxId,
        outboxEventId: id,
        before: logData.before || null,
        after: logData.after || null,
        ipAddress: logData.ipAddress || null,
        userAgent: logData.userAgent || null,
        createdAt: logData.createdAt,
        updatedAt: logData.updatedAt,
      },
      lastError: errorReason || 'Initial database save failure',
    };

    const tmpPath = path.join(
      this.outboxDir,
      `.${id}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
    );
    const targetPath = path.join(this.outboxDir, `${id}.json`);

    let fd: number | null = null;
    try {
      fd = fs.openSync(tmpPath, 'w', 0o600);
      const buffer = Buffer.from(JSON.stringify(entry, null, 2), 'utf8');
      this.writeAllSync(fd, buffer);

      try {
        fs.fsyncSync(fd);
      } catch (fsyncErr: any) {
        if (process.platform !== 'win32') {
          throw fsyncErr;
        }
      }
    } catch (writeErr: any) {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
        fd = null;
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}

      console.error(
        `[CRITICAL AUDIT STORAGE EXHAUSTION: EVENT NOT DURABLY QUEUED] Failed to write critical audit event to disk outbox: ${writeErr?.message}`,
        {
          id,
          action: logData.action,
          resourceType: logData.resourceType,
          resourceId: logData.resourceId,
          error: writeErr?.message,
        }
      );
      throw writeErr;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }

    try {
      fs.renameSync(tmpPath, targetPath);
      this.syncDirectory(this.outboxDir);
    } catch (syncErr: any) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
      try {
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      } catch {}

      console.error(
        `[CRITICAL AUDIT STORAGE EXHAUSTION: EVENT NOT DURABLY QUEUED] Failed to finalize outbox journal entry: ${syncErr?.message}`,
        { id, targetPath, error: syncErr?.message }
      );
      throw syncErr;
    }

    return { id };
  }

  /**
   * Moves srcPath to dstPath without overwriting an existing destination.
   * - On POSIX: uses linkSync + unlinkSync (two-step no-replace fallback, NOT a single-syscall atomic rename).
   *   Fails with EEXIST if dstPath already exists. On Linux, true single-syscall no-replace requires renameat2(RENAME_NOREPLACE).
   * - On Windows: checks destination existence before renameSync (non-atomic best-effort fallback).
   */
  public renameNoReplaceSync(srcPath: string, dstPath: string): void {
    if (process.platform !== 'win32') {
      fs.linkSync(srcPath, dstPath);
      fs.unlinkSync(srcPath);
    } else {
      if (fs.existsSync(dstPath)) {
        const err: any = new Error(`EEXIST: file already exists, rename '${srcPath}' -> '${dstPath}'`);
        err.code = 'EEXIST';
        throw err;
      }
      fs.renameSync(srcPath, dstPath);
    }
  }

  /**
   * Recovers stale processing locks abandoned by killed or crashed workers.
   * Concurrency Guard:
   * - Parses worker ownership token and lease expiration:
   *   Filename format: <baseId>.processing.<workerId>.<pid>.<leaseExpiresAt>
   * - If now < leaseExpiresAt: The lease is still active and valid! NEVER steal.
   * - If now >= leaseExpiresAt:
   *   - If the worker process is confirmed dead (!isProcessAlive(pid)), reclaim immediately.
   *   - If PID still exists but lease expired beyond grace window (stale lease / heartbeat lost), reclaim.
   * - Addresses PID reuse: Lease expiration ensures that even if an unrelated process reuses the PID,
   *   the lock cannot remain held indefinitely.
   */
  public recoverStaleClaims(): number {
    let recovered = 0;
    try {
      if (!fs.existsSync(this.outboxDir)) return 0;
      const files = fs.readdirSync(this.outboxDir);
      const now = Date.now();

      for (const file of files) {
        if (file.includes('.processing.')) {
          const filePath = path.join(this.outboxDir, file);
          try {
            const lstat = fs.lstatSync(filePath);
            if (lstat.isSymbolicLink() || !lstat.isFile()) {
              console.warn(`[SECURITY: IGNORED SYMLINK/NON-REGULAR PROCESSING FILE] [${file}]`);
              continue;
            }
            const parts = file.split('.processing.');
            const baseId = parts[0];
            const lockTag = parts[1] || '';
            const tagSegments = lockTag.split('.');

            let shouldReclaim = false;
            let ownerWorkerId = '';
            let ownerPid = 0;
            let leaseExpiresAt = 0;

            if (tagSegments.length >= 3) {
              // Format: <workerId>.<pid>.<leaseExpiresAt>
              ownerWorkerId = tagSegments[0];
              ownerPid = parseInt(tagSegments[1], 10);
              leaseExpiresAt = parseInt(tagSegments[2], 10);

              if (now < leaseExpiresAt) {
                // Lease is actively held and has NOT expired. Do NOT steal!
                shouldReclaim = false;
              } else {
                // Lease has expired!
                const alive = isProcessAlive(ownerPid);
                if (!alive) {
                  // Confirmed dead process -> reclaim immediately
                  shouldReclaim = true;
                } else {
                  // Process is alive or PID was reused, but lease expired without heartbeat renewal.
                  // Allow a 5 second grace window, then safely reclaim.
                  if (now - leaseExpiresAt > 5000) {
                    shouldReclaim = true;
                  }
                }
              }
            } else {
              // Legacy lock tag format fallback (<pid>_<timestamp>_<rand>)
              const legacySegments = lockTag.split('_');
              ownerPid = parseInt(legacySegments[0], 10);
              const stats = fs.statSync(filePath);

              if (ownerPid && !isNaN(ownerPid)) {
                const alive = isProcessAlive(ownerPid);
                if (!alive) {
                  shouldReclaim = true;
                } else if (now - stats.mtimeMs > this.staleTimeoutMs) {
                  shouldReclaim = true;
                }
              } else if (now - stats.mtimeMs > this.staleTimeoutMs) {
                shouldReclaim = true;
              }
            }

            if (shouldReclaim) {
              const targetPath = path.join(this.outboxDir, `${baseId}.json`);
              try {
                this.renameNoReplaceSync(filePath, targetPath);
                this.syncDirectory(this.outboxDir);
                recovered += 1;
                console.warn(
                  `[CRITICAL AUDIT OUTBOX STALE RECOVERY] Reclaimed abandoned lock [${file}] -> [${baseId}.json] (Worker: ${ownerWorkerId}, PID: ${ownerPid}, Lease Expired: ${now >= leaseExpiresAt})`
                );
              } catch (reclaimErr: any) {
                if (reclaimErr?.code === 'EEXIST') {
                  // Destination already exists: check if src and dst share the same inode (POSIX crash between linkSync and unlinkSync)
                  try {
                    const srcStat = fs.lstatSync(filePath);
                    const dstStat = fs.lstatSync(targetPath);
                    if (srcStat.ino > 0 && srcStat.ino === dstStat.ino) {
                      fs.unlinkSync(filePath);
                      this.syncDirectory(this.outboxDir);
                    } else {
                      console.warn(
                        `[CRITICAL AUDIT OUTBOX RECOVERY COLLISION] Destination [${baseId}.json] already exists; preserving existing file and leaving [${file}] untouched.`
                      );
                    }
                  } catch {}
                } else if (reclaimErr?.code !== 'ENOENT') {
                  console.error(
                    `[CRITICAL AUDIT OUTBOX RECOVERY ERROR] Failed to reclaim [${file}]: ${reclaimErr?.message}`
                  );
                }
              }
            }
          } catch {}
        }
      }
    } catch {}
    return recovered;
  }

  /**
   * Atomically claims a file for the current worker process with an explicit lease.
   */
  public claimFile(
    file: string
  ): { claimedPath: string; id: string; entry: SerializedAuditOutboxEntry; leaseExpiresAt: number } | null {
    const baseId = file.replace(/\.json$/, '');
    const sourcePath = path.join(this.outboxDir, file);
    const leaseExpiresAt = Date.now() + this.leaseDurationMs;
    const processingPath = path.join(
      this.outboxDir,
      `${baseId}.processing.${this.workerId}.${process.pid}.${leaseExpiresAt}`
    );

    try {
      const lstat = fs.lstatSync(sourcePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        console.error(`[SECURITY: REJECTED NON-REGULAR OUTBOX FILE] [${sourcePath}]`);
        return null;
      }
      fs.renameSync(sourcePath, processingPath);
      this.syncDirectory(this.outboxDir);
    } catch {
      // Renamed or claimed by another concurrent worker
      return null;
    }

    try {
      const content = fs.readFileSync(processingPath, 'utf8');
      const entry: SerializedAuditOutboxEntry = JSON.parse(content);
      return { claimedPath: processingPath, id: baseId, entry, leaseExpiresAt };
    } catch (err: any) {
      console.error(
        `[CRITICAL AUDIT OUTBOX CORRUPT ENTRY] File [${file}] could not be parsed. Quarantining to dead-letter:`,
        err?.message
      );
      try {
        const corruptPath = path.join(this.deadLetterDir, `${baseId}.corrupt.json`);
        fs.renameSync(processingPath, corruptPath);
        this.syncDirectory(this.deadLetterDir);
      } catch {}
      return null;
    }
  }

  /**
   * Verifies that this worker still owns the claimed file and that its lease has not expired.
   */
  public verifyOwnership(claimedPath: string): boolean {
    try {
      if (!fs.existsSync(claimedPath)) return false;
      const filename = path.basename(claimedPath);
      const parts = filename.split('.processing.');
      if (parts.length !== 2) return false;
      const segments = parts[1].split('.');
      if (segments.length < 3) return false;

      const ownerWorkerId = segments[0];
      const ownerPid = parseInt(segments[1], 10);
      const leaseExpiresAt = parseInt(segments[2], 10);

      if (ownerWorkerId !== this.workerId || ownerPid !== process.pid) {
        return false;
      }
      if (isNaN(leaseExpiresAt) || Date.now() >= leaseExpiresAt) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Atomically acknowledges and deletes a claimed file by renaming it to a worker-owned
   * `.ack` path first (fencing against concurrent stale-claim recovery) before unlinking.
   * Returns false if ownership was lost or the lease expired.
   */
  public atomicAcknowledge(claimedPath: string, id: string): boolean {
    if (!this.verifyOwnership(claimedPath)) {
      return false;
    }
    const ackPath = path.join(
      this.outboxDir,
      `.${id}.ack.${this.workerId}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`
    );
    try {
      fs.renameSync(claimedPath, ackPath);
    } catch {
      return false;
    }
    try {
      fs.unlinkSync(ackPath);
      this.syncDirectory(this.outboxDir);
    } catch {}
    return true;
  }

  /**
   * Renews the active lease for a claimed file by updating its lease expiration timestamp.
   * Returns null if ownership was lost or the lease already expired.
   */
  public renewLease(claimedPath: string, additionalMs?: number): string | null {
    try {
      if (!this.verifyOwnership(claimedPath)) return null;
      const dir = path.dirname(claimedPath);
      const filename = path.basename(claimedPath);
      const parts = filename.split('.processing.');
      if (parts.length !== 2) return null;

      const baseId = parts[0];
      const newExpiresAt = Date.now() + (additionalMs ?? this.leaseDurationMs);
      const newFilename = `${baseId}.processing.${this.workerId}.${process.pid}.${newExpiresAt}`;
      const newPath = path.join(dir, newFilename);

      fs.renameSync(claimedPath, newPath);
      this.syncDirectory(dir);
      return newPath;
    } catch {
      return null;
    }
  }

  /**
   * Flushes queued audit records from disk outbox to MongoDB.
   * Multi-process safe: Uses atomic lease renaming.
   * Idempotency: Uses partial unique index and payload hash confirmation.
   */
  public async flush(auditLogRepo: IAuditLogRepository): Promise<{ flushed: number; remaining: number }> {
    this.ensureDirectories();
    this.cleanupOrphanedTempFiles();
    this.recoverStaleClaims();

    let files: string[] = [];
    try {
      files = fs.readdirSync(this.outboxDir).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
    } catch {
      return { flushed: 0, remaining: 0 };
    }

    if (files.length === 0) {
      return { flushed: 0, remaining: 0 };
    }

    let flushed = 0;

    for (const file of files) {
      const claim = this.claimFile(file);
      if (!claim) continue;

      let { claimedPath, id, entry } = claim;

      try {
        // Ownership check 1: before processing
        if (!this.verifyOwnership(claimedPath)) {
          console.warn(
            `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] lost ownership of [${id}] before processing. Aborting.`
          );
          continue;
        }

        // Pre-check: if MongoDB is connected, verify if this event was already saved
        if (mongoose.connection && mongoose.connection.readyState === 1) {
          try {
            const existing = await AuditLogModel.findOne({
              $or: [
                { outboxEventId: id },
                { 'metadata.outboxEventId': id },
              ],
            }).lean().exec();

            if (existing) {
              // Verify immutable identity before purging
              const existingHash = computeEventIdentityHash({
                action: (existing as any).action,
                resourceType: (existing as any).resourceType,
                resourceId: (existing as any).resourceId,
                actorId: (existing as any).actorId,
                description: (existing as any).description,
              });
              const expectedHash = entry.payloadHash || computeEventIdentityHash({
                action: entry.auditLog.action,
                resourceType: entry.auditLog.resourceType,
                resourceId: entry.auditLog.resourceId,
                actorId: entry.auditLog.actorId,
                description: entry.auditLog.description,
              });

              if (existingHash === expectedHash) {
                if (!this.atomicAcknowledge(claimedPath, id)) {
                  console.warn(
                    `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] lost ownership of [${id}] before deduplication purge. Aborting.`
                  );
                  continue;
                }
                flushed += 1;
                console.info(
                  `[CRITICAL AUDIT OUTBOX DEDUPLICATED] Event [${id}] already recorded in database with verified identity. Outbox record purged.`
                );
                continue;
              }
            }
          } catch {}
        }

        // Reconstitute AuditLog domain entity
        const auditLog = AuditLog.reconstitute({
          id: entry.auditLog.id || '',
          actorId: entry.auditLog.actorId,
          actorRole: entry.auditLog.actorRole as any,
          actorName: entry.auditLog.actorName,
          actorEmail: entry.auditLog.actorEmail,
          action: entry.auditLog.action as any,
          resourceType: entry.auditLog.resourceType,
          resourceId: entry.auditLog.resourceId,
          description: entry.auditLog.description,
          metadata: entry.auditLog.metadata,
          outboxEventId: id,
          before: entry.auditLog.before,
          after: entry.auditLog.after,
          ipAddress: entry.auditLog.ipAddress,
          userAgent: entry.auditLog.userAgent,
          createdAt: entry.auditLog.createdAt ? new Date(entry.auditLog.createdAt) : new Date(),
          updatedAt: entry.auditLog.updatedAt ? new Date(entry.auditLog.updatedAt) : new Date(),
        });

        // Ownership check 2: renew lease immediately before MongoDB persistence
        const renewedPath = this.renewLease(claimedPath);
        if (!renewedPath) {
          console.warn(
            `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] lost ownership of [${id}] before MongoDB persistence. Aborting save.`
          );
          continue;
        }
        claimedPath = renewedPath;

        try {
          await auditLogRepo.save(auditLog);
        } catch (saveErr: any) {
          // If MongoDB duplicate key error (code 11000) occurred on outboxEventId:
          if (saveErr?.code === 11000) {
            let confirmedDuplicate = false;
            if (mongoose.connection && mongoose.connection.readyState === 1) {
              const duplicateDoc = await AuditLogModel.findOne({
                $or: [{ outboxEventId: id }, { 'metadata.outboxEventId': id }],
              }).lean().exec();

              if (duplicateDoc) {
                const docHash = computeEventIdentityHash({
                  action: (duplicateDoc as any).action,
                  resourceType: (duplicateDoc as any).resourceType,
                  resourceId: (duplicateDoc as any).resourceId,
                  actorId: (duplicateDoc as any).actorId,
                  description: (duplicateDoc as any).description,
                });
                const expectedHash = entry.payloadHash || computeEventIdentityHash({
                  action: entry.auditLog.action,
                  resourceType: entry.auditLog.resourceType,
                  resourceId: entry.auditLog.resourceId,
                  actorId: entry.auditLog.actorId,
                  description: entry.auditLog.description,
                });

                if (docHash === expectedHash) {
                  confirmedDuplicate = true;
                }
              }
            }
            if (confirmedDuplicate) {
              console.info(
                `[CRITICAL AUDIT OUTBOX CONCURRENT DEDUPLICATION CONFIRMED] Event [${id}] duplicate-key resolved with matching identity.`
              );
            } else {
              throw saveErr;
            }
          } else {
            throw saveErr;
          }
        }

        // Ownership check 3 + atomic fence: rename to .ack before unlinking
        if (!this.atomicAcknowledge(claimedPath, id)) {
          console.warn(
            `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] lost ownership of [${id}] during MongoDB persistence. Will not acknowledge or delete claim.`
          );
          continue;
        }

        flushed += 1;
        console.info(
          `[CRITICAL AUDIT OUTBOX RECONCILED] Successfully flushed audit entry [${id}] for action "${auditLog.action}".`
        );
      } catch (flushErr: any) {
        // Atomically fence ownership before mutating or moving the claimed file on error
        if (!this.verifyOwnership(claimedPath)) {
          console.warn(
            `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] lost ownership of [${id}] before error handling. Skipping retry/dead-letter mutation.`
          );
          continue;
        }

        const stagingPath = path.join(
          this.outboxDir,
          `.${id}.staging.${this.workerId}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}`
        );
        try {
          fs.renameSync(claimedPath, stagingPath);
        } catch {
          console.warn(
            `[CRITICAL AUDIT OUTBOX OWNERSHIP LOST] Worker [${this.workerId}] failed atomic staging fence for [${id}]. Aborting error mutation.`
          );
          continue;
        }

        entry.retryCount += 1;
        entry.lastError = flushErr?.message || 'Flush persistence failed';

        if (entry.retryCount >= this.maxRetries) {
          try {
            const deadLetterPath = path.join(this.deadLetterDir, `${id}.json`);
            const dlTmp = path.join(this.deadLetterDir, `.${id}.tmp.${process.pid}.${crypto.randomBytes(3).toString('hex')}`);
            let dlFd: number | null = null;
            try {
              dlFd = fs.openSync(dlTmp, 'w', 0o600);
              this.writeAllSync(dlFd, Buffer.from(JSON.stringify(entry, null, 2), 'utf8'));
              try { fs.fsyncSync(dlFd); } catch (e) { if (process.platform !== 'win32') throw e; }
            } finally {
              if (dlFd !== null) try { fs.closeSync(dlFd); } catch {}
            }
            fs.renameSync(dlTmp, deadLetterPath);
            this.syncDirectory(this.deadLetterDir);
            fs.unlinkSync(stagingPath);
            this.syncDirectory(this.outboxDir);
            console.error(
              `[CRITICAL AUDIT DEAD LETTER] Audit event [${id}] (Action: "${entry.auditLog.action}") exceeded maximum retries (${this.maxRetries}). Archived in dead-letter queue. DO NOT DROP EVENT: Manual operator review required. Last error: ${entry.lastError}`
            );
          } catch (dlErr: any) {
            console.error(
              `[CRITICAL AUDIT DEAD LETTER ARCHIVAL FAILED] Could not move event [${id}] to dead-letter: ${dlErr?.message}. Reverting to queue for next retry.`
            );
            try {
              fs.renameSync(stagingPath, path.join(this.outboxDir, `${id}.json`));
            } catch {}
          }
        } else {
          try {
            const retryTmp = path.join(this.outboxDir, `.${id}.tmp.${process.pid}.${crypto.randomBytes(3).toString('hex')}`);
            let rFd: number | null = null;
            try {
              rFd = fs.openSync(retryTmp, 'w', 0o600);
              this.writeAllSync(rFd, Buffer.from(JSON.stringify(entry, null, 2), 'utf8'));
              try { fs.fsyncSync(rFd); } catch (e) { if (process.platform !== 'win32') throw e; }
            } finally {
              if (rFd !== null) try { fs.closeSync(rFd); } catch {}
            }
            fs.renameSync(retryTmp, path.join(this.outboxDir, `${id}.json`));
            fs.unlinkSync(stagingPath);
            this.syncDirectory(this.outboxDir);
          } catch {
            try { fs.renameSync(stagingPath, path.join(this.outboxDir, `${id}.json`)); } catch {}
          }
        }
      }
    }

    let remaining = 0;
    try {
      remaining = fs.readdirSync(this.outboxDir).filter((f) => f.endsWith('.json') && !f.startsWith('.')).length;
    } catch {}

    return { flushed, remaining };
  }

  public getOutboxCount(): number {
    try {
      if (!fs.existsSync(this.outboxDir)) return 0;
      return fs
        .readdirSync(this.outboxDir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  public getOutboxEntries(): SerializedAuditOutboxEntry[] {
    const entries: SerializedAuditOutboxEntry[] = [];
    try {
      if (!fs.existsSync(this.outboxDir)) return entries;
      const files = fs
        .readdirSync(this.outboxDir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.'));
      for (const file of files) {
        try {
          const content = fs.readFileSync(path.join(this.outboxDir, file), 'utf8');
          entries.push(JSON.parse(content));
        } catch {}
      }
    } catch {}
    return entries;
  }

  public getDeadLetterCount(): number {
    try {
      if (!fs.existsSync(this.deadLetterDir)) return 0;
      return fs
        .readdirSync(this.deadLetterDir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.')).length;
    } catch {
      return 0;
    }
  }

  public getDeadLetterEntries(): any[] {
    const entries: any[] = [];
    try {
      if (!fs.existsSync(this.deadLetterDir)) return entries;
      const files = fs
        .readdirSync(this.deadLetterDir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.'));
      for (const file of files) {
        try {
          const content = fs.readFileSync(path.join(this.deadLetterDir, file), 'utf8');
          entries.push(JSON.parse(content));
        } catch {}
      }
    } catch {}
    return entries;
  }

  public clearOutbox(): void {
    try {
      if (fs.existsSync(this.outboxDir)) {
        const files = fs.readdirSync(this.outboxDir);
        for (const file of files) {
          if (file.endsWith('.json') || file.includes('.processing.') || file.startsWith('.')) {
            try {
              fs.unlinkSync(path.join(this.outboxDir, file));
            } catch {}
          }
        }
      }
    } catch {}
  }
}
