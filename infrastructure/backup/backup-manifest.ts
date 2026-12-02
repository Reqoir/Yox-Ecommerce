/**
 * @file backup-manifest.ts
 * @description SHA-256 checksums, MongoDB schema/count/index inventory, and HKDF-HMAC-SHA256
 * authenticated backup manifests.
 */

import fs from 'fs';
import crypto from 'crypto';
import { deriveBackupKeys } from './backup-crypto';

export interface CollectionMetadata {
  count: number;
  indexes: Array<{
    name: string;
    key: Record<string, any>;
    unique?: boolean;
    sparse?: boolean;
    partialFilterExpression?: Record<string, any>;
  }>;
  options: Record<string, any>;
}

export interface BackupManifestPayload {
  formatVersion: '2.0';
  timestamp: string;
  dbName: string;
  saltHex: string;
  ciphertextSha256: string;
  plaintextSha256: string;
  collections: Record<string, CollectionMetadata>;
}

export interface SignedBackupManifest {
  payload: BackupManifestPayload;
  hmacSha256: string;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

export function canonicalizePayload(payload: BackupManifestPayload): string {
  return JSON.stringify(payload);
}

export function signManifestPayload(payload: BackupManifestPayload, masterKey: Buffer): string {
  const salt = Buffer.from(payload.saltHex, 'hex');
  const { manifestMacKey } = deriveBackupKeys(masterKey, salt);
  return crypto.createHmac('sha256', manifestMacKey).update(canonicalizePayload(payload), 'utf8').digest('hex');
}

export function verifyManifestHmac(manifest: SignedBackupManifest, masterKey: Buffer): boolean {
  if (!manifest?.payload || !manifest?.hmacSha256 || !/^[a-f0-9]{64}$/i.test(manifest.hmacSha256)) {
    return false;
  }
  const expected = signManifestPayload(manifest.payload, masterKey);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(manifest.hmacSha256.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Extracts collection names, document counts, index definitions, and options from a connected MongoDB Db.
 */
export async function extractMongoMetadata(db: any): Promise<Record<string, CollectionMetadata>> {
  const collectionsMeta: Record<string, CollectionMetadata> = {};
  const listCols = await db.listCollections().toArray();
  const optionsMap = new Map<string, Record<string, any>>();
  for (const colInfo of listCols) {
    if (colInfo?.name && !String(colInfo.name).startsWith('system.')) {
      optionsMap.set(colInfo.name, colInfo.options || {});
    }
  }

  for (const cname of Array.from(optionsMap.keys()).sort()) {
    const col = db.collection(cname);
    const count = await col.countDocuments({});
    const rawIndexes = await col.listIndexes().toArray();
    const indexes = rawIndexes
      .map((idx: any) => {
        const entry: any = {
          name: idx.name,
          key: idx.key || {},
        };
        if (idx.unique) entry.unique = true;
        if (idx.sparse) entry.sparse = true;
        if (idx.partialFilterExpression) entry.partialFilterExpression = idx.partialFilterExpression;
        return entry;
      })
      .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

    collectionsMeta[cname] = {
      count,
      indexes,
      options: optionsMap.get(cname) || {},
    };
  }

  return collectionsMeta;
}

export async function generateSignedManifest(params: {
  db: any;
  dbName: string;
  timestamp: string;
  saltHex: string;
  ciphertextPath: string;
  plaintextPath: string;
  masterKey: Buffer;
  outputPath: string;
}): Promise<SignedBackupManifest> {
  const collections = await extractMongoMetadata(params.db);
  const payload: BackupManifestPayload = {
    formatVersion: '2.0',
    timestamp: params.timestamp,
    dbName: params.dbName,
    saltHex: params.saltHex,
    ciphertextSha256: computeFileSha256(params.ciphertextPath),
    plaintextSha256: computeFileSha256(params.plaintextPath),
    collections,
  };

  const manifest: SignedBackupManifest = {
    payload,
    hmacSha256: signManifestPayload(payload, params.masterKey),
  };

  const tmpPath = `${params.outputPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(manifest, null, 2), 'utf8');
    try {
      fs.fsyncSync(fd);
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, params.outputPath);
  if (process.platform !== 'win32') {
    fs.chmodSync(params.outputPath, 0o600);
  }
  return manifest;
}

export async function verifySignedManifest(params: {
  manifestPath: string;
  masterKey: Buffer;
  ciphertextPath?: string;
  plaintextPath?: string;
  db?: any;
}): Promise<SignedBackupManifest> {
  const st = fs.lstatSync(params.manifestPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`[SECURITY: INVALID MANIFEST] [${params.manifestPath}] must be a regular non-symlink file.`);
  }
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
    throw new Error(`[SECURITY: UNSAFE MANIFEST PERMISSIONS] [${params.manifestPath}] must be <= 0600.`);
  }

  const manifest: SignedBackupManifest = JSON.parse(fs.readFileSync(params.manifestPath, 'utf8'));
  if (!verifyManifestHmac(manifest, params.masterKey)) {
    throw new Error('[MANIFEST VERIFICATION FAILED] Invalid HMAC-SHA256 signature (tampered or wrong key).');
  }

  if (params.ciphertextPath) {
    const actualCipherSha = computeFileSha256(params.ciphertextPath);
    if (actualCipherSha !== manifest.payload.ciphertextSha256) {
      throw new Error('[MANIFEST VERIFICATION FAILED] Ciphertext SHA-256 mismatch.');
    }
  }

  if (params.plaintextPath) {
    const actualPlainSha = computeFileSha256(params.plaintextPath);
    if (actualPlainSha !== manifest.payload.plaintextSha256) {
      throw new Error('[MANIFEST VERIFICATION FAILED] Plaintext SHA-256 mismatch.');
    }
  }

  if (params.db) {
    const actualCols = await extractMongoMetadata(params.db);
    const expectedCols = manifest.payload.collections;
    const expNames = Object.keys(expectedCols).sort();
    const actNames = Object.keys(actualCols).sort();
    if (JSON.stringify(expNames) !== JSON.stringify(actNames)) {
      throw new Error(
        `[MANIFEST VERIFICATION FAILED] Collection mismatch. Expected [${expNames.join(',')}], got [${actNames.join(',')}].`
      );
    }

    for (const cname of expNames) {
      if (expectedCols[cname].count !== actualCols[cname].count) {
        throw new Error(
          `[MANIFEST VERIFICATION FAILED] Count mismatch on ${cname}: expected ${expectedCols[cname].count}, got ${actualCols[cname].count}.`
        );
      }
      if (JSON.stringify(expectedCols[cname].indexes) !== JSON.stringify(actualCols[cname].indexes)) {
        throw new Error(`[MANIFEST VERIFICATION FAILED] Index mismatch on ${cname}.`);
      }
    }
  }

  return manifest;
}
