/**
 * @file backup-pipeline.ts
 * @description Hardened backup orchestrator with credential-free mongodump (--config),
 * isolated staging, atomic finalization, structured JSON logging, and verified-only retention.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawnSync } from 'child_process';
import { ensureSecureDirectory, encryptArchiveFile, loadAndValidateMasterKey } from './backup-crypto';
import { generateSignedManifest, verifySignedManifest } from './backup-manifest';

export interface StructuredBackupLog {
  timestamp: string;
  event: string;
  dbName: string;
  details?: Record<string, any>;
}

export function emitStructuredLog(
  event: string,
  dbName: string,
  details?: Record<string, any>,
  sink: (line: string) => void = (line) => console.log(line)
): void {
  const entry: StructuredBackupLog = {
    timestamp: new Date().toISOString(),
    event,
    dbName,
    ...(details ? { details } : {}),
  };
  sink(JSON.stringify(entry));
}

export interface RunEncryptedBackupOptions {
  backupRoot: string;
  mongoUri: string;
  dbName: string;
  keyPath: string;
  db: any;
  timestamp?: string;
  mongodumpBin?: string;
  simulateFailureStage?: 'dump' | 'encrypt' | 'manifest';
  logSink?: (line: string) => void;
}

export interface RunEncryptedBackupResult {
  archivePath: string;
  manifestPath: string;
  timestamp: string;
}

/**
 * Executes an atomic, encrypted MongoDB backup:
 * 1. Validates 0700 directories & 0600 key file.
 * 2. Writes MongoDB URI to a 0600 temp config file (--config) so credentials never appear in argv.
 * 3. Dumps to staging, encrypts with AES-256-GCM, signs manifest, and atomically moves to archives/manifests.
 * 4. On any error, purges staging without touching existing archives or manifests.
 */
export async function runEncryptedBackup(options: RunEncryptedBackupOptions): Promise<RunEncryptedBackupResult> {
  const timestamp = options.timestamp ?? new Date().toISOString().replace(/[:.]/g, '-');
  const archivesDir = path.join(options.backupRoot, 'archives');
  const manifestsDir = path.join(options.backupRoot, 'manifests');
  const stagingRoot = path.join(options.backupRoot, 'staging');

  ensureSecureDirectory(options.backupRoot);
  ensureSecureDirectory(archivesDir);
  ensureSecureDirectory(manifestsDir);
  ensureSecureDirectory(stagingRoot);

  const masterKey = loadAndValidateMasterKey(options.keyPath);
  const runId = `${timestamp}_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const stagingDir = path.join(stagingRoot, `run_${runId}`);
  ensureSecureDirectory(stagingDir);

  const configPath = path.join(stagingDir, 'mongodump.conf');
  const plainDumpPath = path.join(stagingDir, `${options.dbName}_${timestamp}.gz`);
  const encStagingPath = path.join(stagingDir, `${options.dbName}_${timestamp}.gz.enc`);
  const manifestStagingPath = path.join(stagingDir, `${options.dbName}_${timestamp}.manifest.json`);

  const finalArchivePath = path.join(archivesDir, `${options.dbName}_${timestamp}.gz.enc`);
  const finalManifestPath = path.join(manifestsDir, `${options.dbName}_${timestamp}.manifest.json`);

  emitStructuredLog('backup_started', options.dbName, { timestamp }, options.logSink);

  try {
    // Write 0600 config file so MONGODB_URI never appears in process argv
    const cfgFd = fs.openSync(configPath, 'w', 0o600);
    try {
      fs.writeFileSync(cfgFd, `uri: "${options.mongoUri.replace(/"/g, '\\"')}"\n`, 'utf8');
    } finally {
      fs.closeSync(cfgFd);
    }

    if (options.simulateFailureStage === 'dump') {
      throw new Error('Simulated mongodump interruption.');
    }

    const dumpBin = options.mongodumpBin || 'mongodump';
    const dumpRes = spawnSync(
      dumpBin,
      ['--config', configPath, `--archive=${plainDumpPath}`, '--gzip', '--quiet'],
      { encoding: 'utf8' }
    );
    if (dumpRes.error || dumpRes.status !== 0 || !fs.existsSync(plainDumpPath)) {
      throw new Error(
        `mongodump failed (exit=${dumpRes.status}): ${dumpRes.error?.message || dumpRes.stderr || 'unknown error'}`
      );
    }

    if (options.simulateFailureStage === 'encrypt') {
      throw new Error('Simulated encryption failure.');
    }

    const { saltHex } = encryptArchiveFile(plainDumpPath, encStagingPath, masterKey);

    if (options.simulateFailureStage === 'manifest') {
      throw new Error('Simulated manifest generation failure.');
    }

    await generateSignedManifest({
      db: options.db,
      dbName: options.dbName,
      timestamp,
      saltHex,
      ciphertextPath: encStagingPath,
      plaintextPath: plainDumpPath,
      masterKey,
      outputPath: manifestStagingPath,
    });

    // Atomic finalization into archives/ and manifests/
    fs.renameSync(encStagingPath, finalArchivePath);
    fs.renameSync(manifestStagingPath, finalManifestPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(finalArchivePath, 0o600);
      fs.chmodSync(finalManifestPath, 0o600);
    }

    emitStructuredLog(
      'backup_completed',
      options.dbName,
      { archive: path.basename(finalArchivePath), manifest: path.basename(finalManifestPath) },
      options.logSink
    );

    return {
      archivePath: finalArchivePath,
      manifestPath: finalManifestPath,
      timestamp,
    };
  } catch (err: any) {
    emitStructuredLog('backup_failed', options.dbName, { error: err?.message }, options.logSink);
    throw err;
  } finally {
    // Always purge staging directory (never touches archives/ or manifests/)
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Verified-only retention:
 * - Aborts immediately without deleting anything if `currentBackupVerified` is false.
 * - Evaluates only encrypted `.gz.enc` archives that have a valid signed manifest.
 * - Never deletes historical plaintext `.gz` archives or reduces verified count below `minVerifiedRetain`.
 */
export async function applyVerifiedRetention(options: {
  backupRoot: string;
  masterKey: Buffer;
  currentBackupVerified: boolean;
  retentionDays: number;
  minVerifiedRetain: number;
  nowMs?: number;
  logSink?: (line: string) => void;
}): Promise<{ deleted: string[]; skippedReason?: string }> {
  if (!options.currentBackupVerified) {
    emitStructuredLog(
      'retention_skipped',
      'all',
      { reason: 'current_backup_not_verified' },
      options.logSink
    );
    return { deleted: [], skippedReason: 'current_backup_not_verified' };
  }

  const archivesDir = path.join(options.backupRoot, 'archives');
  const manifestsDir = path.join(options.backupRoot, 'manifests');
  if (!fs.existsSync(archivesDir) || !fs.existsSync(manifestsDir)) {
    return { deleted: [] };
  }

  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs = options.retentionDays * 24 * 60 * 60 * 1000;

  const files = fs
    .readdirSync(archivesDir)
    .filter((f) => f.endsWith('.gz.enc') && !f.startsWith('.'))
    .sort();

  const verifiedEntries: Array<{ file: string; archivePath: string; manifestPath: string; mtimeMs: number }> = [];
  for (const file of files) {
    const archivePath = path.join(archivesDir, file);
    const manifestName = file.replace(/\.gz\.enc$/, '.manifest.json');
    const manifestPath = path.join(manifestsDir, manifestName);
    if (!fs.existsSync(manifestPath)) continue;
    try {
      await verifySignedManifest({
        manifestPath,
        masterKey: options.masterKey,
        ciphertextPath: archivePath,
      });
      const st = fs.lstatSync(archivePath);
      verifiedEntries.push({ file, archivePath, manifestPath, mtimeMs: st.mtimeMs });
    } catch {
      // Unverified archives are never counted as valid retention anchors
    }
  }

  if (verifiedEntries.length <= options.minVerifiedRetain) {
    return { deleted: [], skippedReason: 'min_verified_retain_guard' };
  }

  const deleted: string[] = [];
  let remainingVerified = verifiedEntries.length;
  for (const entry of verifiedEntries) {
    if (remainingVerified <= options.minVerifiedRetain) break;
    if (nowMs - entry.mtimeMs > cutoffMs) {
      fs.unlinkSync(entry.archivePath);
      fs.unlinkSync(entry.manifestPath);
      deleted.push(entry.file);
      remainingVerified -= 1;
    }
  }

  return { deleted };
}
