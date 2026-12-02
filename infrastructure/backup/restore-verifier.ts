/**
 * @file restore-verifier.ts
 * @description Isolated MongoDB restore verifier on port 27018.
 * Verifies manifest HMAC + ciphertext SHA-256, decrypts to 0700 scratch dir,
 * launches an isolated mongod on port 27018, restores, and verifies counts/indexes.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { decryptArchiveFile, ensureSecureDirectory, loadAndValidateMasterKey } from './backup-crypto';

const mongodbPath = require.resolve('mongodb', {
  paths: [process.cwd(), path.resolve(__dirname, '../../server/node_modules')],
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { MongoClient } = require(mongodbPath);
import { verifySignedManifest } from './backup-manifest';
import { emitStructuredLog } from './backup-pipeline';

export interface VerifyIsolatedRestoreOptions {
  archivePath: string;
  manifestPath: string;
  keyPath: string;
  dbName: string;
  scratchRoot: string;
  port?: number;
  mongodBin?: string;
  mongorestoreBin?: string;
  logSink?: (line: string) => void;
}

export async function verifyIsolatedRestore(options: VerifyIsolatedRestoreOptions): Promise<{
  verifiedCollections: number;
  port: number;
}> {
  const port = options.port ?? 27018;
  if (port === 27017) {
    throw new Error('[SAFETY ABORT] Isolated restore verifier must NEVER target port 27017.');
  }

  ensureSecureDirectory(options.scratchRoot);
  const runDir = path.join(options.scratchRoot, `restore_verify_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  const dbPath = path.join(runDir, 'mongod_data');
  ensureSecureDirectory(runDir);
  ensureSecureDirectory(dbPath);

  const masterKey = loadAndValidateMasterKey(options.keyPath);
  const decryptedPath = path.join(runDir, 'decrypted.gz');
  const logPath = path.join(runDir, 'mongod.log');

  let mongodProc: ReturnType<typeof spawn> | null = null;
  let mongoClient: any = null;

  try {
    // 1. Pre-restore manifest HMAC + ciphertext SHA-256 verification
    await verifySignedManifest({
      manifestPath: options.manifestPath,
      masterKey,
      ciphertextPath: options.archivePath,
    });

    // 2. Decrypt & verify plaintext SHA-256
    decryptArchiveFile(options.archivePath, decryptedPath, masterKey);
    await verifySignedManifest({
      manifestPath: options.manifestPath,
      masterKey,
      plaintextPath: decryptedPath,
    });

    // 3. Launch isolated mongod on port 27018
    const mongodBin = options.mongodBin || 'mongod';
    mongodProc = spawn(
      mongodBin,
      ['--port', String(port), '--bind_ip', '127.0.0.1', '--dbpath', dbPath, '--logpath', logPath],
      { stdio: 'ignore' }
    );

    // Wait for isolated mongod readiness
    const uri = `mongodb://127.0.0.1:${port}`;
    let connected = false;
    for (let i = 0; i < 30; i++) {
      try {
        mongoClient = new MongoClient(uri, { serverSelectionTimeoutMS: 500 });
        await mongoClient.connect();
        await mongoClient.db('admin').command({ ping: 1 });
        connected = true;
        break;
      } catch {
        if (mongoClient) {
          await mongoClient.close().catch(() => undefined);
          mongoClient = null;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!connected || !mongoClient) {
      throw new Error(`Isolated mongod on port ${port} failed to start.`);
    }

    // 4. Restore into isolated mongod
    const restoreBin = options.mongorestoreBin || 'mongorestore';
    const restoreRes = spawnSync(
      restoreBin,
      ['--port', String(port), `--archive=${decryptedPath}`, '--gzip', '--drop', '--quiet'],
      { encoding: 'utf8' }
    );
    if (restoreRes.error || restoreRes.status !== 0) {
      throw new Error(
        `mongorestore failed (exit=${restoreRes.status}): ${restoreRes.error?.message || restoreRes.stderr}`
      );
    }

    // 5. Verify collections, counts, and indexes against signed manifest
    const verified = await verifySignedManifest({
      manifestPath: options.manifestPath,
      masterKey,
      db: mongoClient.db(options.dbName),
    });

    const verifiedCollections = Object.keys(verified.payload.collections).length;
    emitStructuredLog(
      'restore_verified',
      options.dbName,
      { port, verifiedCollections, archive: path.basename(options.archivePath) },
      options.logSink
    );

    return { verifiedCollections, port };
  } catch (err: any) {
    emitStructuredLog('restore_failed', options.dbName, { port, error: err?.message }, options.logSink);
    throw err;
  } finally {
    if (mongoClient) {
      try {
        await mongoClient.db('admin').command({ shutdown: 1, force: true });
      } catch {}
      await mongoClient.close().catch(() => undefined);
    }
    if (mongodProc && !mongodProc.killed) {
      try { mongodProc.kill('SIGTERM'); } catch {}
    }
    // Wait briefly for Windows file locks to release before cleaning scratch
    await new Promise((r) => setTimeout(r, 300));
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {}
  }
}
