/**
 * @file backup-crypto.ts
 * @description Hardened AES-256-GCM authenticated encryption and HKDF-SHA256 key separation
 * for Yox Fashion MongoDB backups.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const BACKUP_MAGIC = Buffer.from('YOXBK1', 'ascii'); // 6 bytes
export const SALT_LEN = 16;
export const IV_LEN = 12;
export const TAG_LEN = 16;
export const KEY_LEN = 32;

export interface DerivedBackupKeys {
  encryptionKey: Buffer;
  manifestMacKey: Buffer;
}

/**
 * Ensures a directory exists, is not a symlink, and has 0700 permissions on POSIX.
 */
export function ensureSecureDirectory(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
  const st = fs.lstatSync(dirPath);
  if (st.isSymbolicLink()) {
    throw new Error(`[SECURITY: SYMLINK DIRECTORY REJECTED] Path [${dirPath}] is a symbolic link.`);
  }
  if (!st.isDirectory()) {
    throw new Error(`[STORAGE ERROR] Path [${dirPath}] is not a directory.`);
  }
  if (process.platform !== 'win32') {
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      throw new Error(`[SECURITY: OWNERSHIP MISMATCH] Directory [${dirPath}] UID ${st.uid} !== ${process.getuid()}`);
    }
    if ((st.mode & 0o077) !== 0) {
      fs.chmodSync(dirPath, 0o700);
    }
    const noFollow = (fs.constants as any).O_NOFOLLOW;
    if (typeof noFollow !== 'number' || noFollow <= 0) {
      throw new Error('[POSIX SECURITY FAILURE: O_NOFOLLOW UNAVAILABLE]');
    }
    const fd = fs.openSync(dirPath, fs.constants.O_RDONLY | noFollow);
    fs.closeSync(fd);
  }
}

/**
 * Derives cryptographically distinct encryption and manifest-MAC keys from a 32-byte master key
 * using HKDF-SHA256.
 */
export function deriveBackupKeys(masterKey: Buffer, salt: Buffer): DerivedBackupKeys {
  if (!Buffer.isBuffer(masterKey) || masterKey.length < KEY_LEN) {
    throw new Error(`Master key must be a Buffer of at least ${KEY_LEN} bytes.`);
  }
  if (!Buffer.isBuffer(salt) || salt.length !== SALT_LEN) {
    throw new Error(`Salt must be a ${SALT_LEN}-byte Buffer.`);
  }

  const encryptionKey = Buffer.from(
    crypto.hkdfSync('sha256', masterKey, salt, Buffer.from('yox-backup-encryption-key-v1', 'utf8'), KEY_LEN)
  );
  const manifestMacKey = Buffer.from(
    crypto.hkdfSync('sha256', masterKey, salt, Buffer.from('yox-backup-hmac-manifest-key-v1', 'utf8'), KEY_LEN)
  );

  return { encryptionKey, manifestMacKey };
}

/**
 * Atomically provisions a new 32-byte master key with O_CREAT | O_EXCL (fails closed if key exists).
 */
export function provisionBackupKey(keyPath: string): Buffer {
  ensureSecureDirectory(path.dirname(keyPath));
  const masterKey = crypto.randomBytes(KEY_LEN);
  const hexKey = masterKey.toString('hex') + '\n';
  const fd = fs.openSync(keyPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    fs.writeFileSync(fd, hexKey, { encoding: 'utf8' });
    try {
      fs.fsyncSync(fd);
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  } finally {
    fs.closeSync(fd);
  }
  return masterKey;
}

/**
 * Validates key file permissions/ownership and loads the 32-byte master key.
 */
export function loadAndValidateMasterKey(keyPath: string): Buffer {
  const st = fs.lstatSync(keyPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`[SECURITY: INVALID KEY FILE] [${keyPath}] must be a regular non-symlink file.`);
  }
  if (process.platform !== 'win32') {
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      throw new Error(`[SECURITY: KEY OWNERSHIP MISMATCH] [${keyPath}] UID ${st.uid} !== ${process.getuid()}`);
    }
    if ((st.mode & 0o077) !== 0) {
      throw new Error(`[SECURITY: UNSAFE KEY PERMISSIONS] [${keyPath}] mode ${ (st.mode & 0o777).toString(8) } must be <= 0600.`);
    }
  }
  const raw = fs.readFileSync(keyPath, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error(`[SECURITY: INVALID KEY FORMAT] Expected 64-character hex master key in [${keyPath}].`);
  }
  return Buffer.from(raw, 'hex');
}

/**
 * Encrypts a plaintext archive file using AES-256-GCM with HKDF-derived key and authenticated header.
 * Format: [6B magic "YOXBK1"][16B salt][12B IV][ciphertext][16B authTag]
 * Writes to temp file with 0600 mode, fsyncs, and atomically renames to dstPath.
 */
export function encryptArchiveFile(
  srcPath: string,
  dstPath: string,
  masterKey: Buffer,
  salt: Buffer = crypto.randomBytes(SALT_LEN)
): { saltHex: string } {
  const plaintext = fs.readFileSync(srcPath);
  const iv = crypto.randomBytes(IV_LEN);
  const { encryptionKey } = deriveBackupKeys(masterKey, salt);

  const header = Buffer.concat([BACKUP_MAGIC, salt, iv]);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const tmpPath = `${dstPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w', 0o600);
    fs.writeFileSync(fd, Buffer.concat([header, ciphertext, authTag]));
    try {
      fs.fsyncSync(fd);
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }

  fs.renameSync(tmpPath, dstPath);
  if (process.platform !== 'win32') {
    fs.chmodSync(dstPath, 0o600);
  }
  return { saltHex: salt.toString('hex') };
}

/**
 * Decrypts and authenticates an AES-256-GCM backup archive.
 * Fails closed on wrong key, truncated file, header modification, or ciphertext/tag tampering.
 */
export function decryptArchiveFile(srcPath: string, dstPath: string, masterKey: Buffer): { salt: Buffer } {
  const data = fs.readFileSync(srcPath);
  const headerLen = BACKUP_MAGIC.length + SALT_LEN + IV_LEN;
  if (data.length < headerLen + TAG_LEN) {
    throw new Error('[DECRYPT FAILED] Archive is truncated or malformed.');
  }

  const magic = data.subarray(0, BACKUP_MAGIC.length);
  if (!magic.equals(BACKUP_MAGIC)) {
    throw new Error('[DECRYPT FAILED] Invalid archive magic header.');
  }

  const salt = data.subarray(BACKUP_MAGIC.length, BACKUP_MAGIC.length + SALT_LEN);
  const iv = data.subarray(BACKUP_MAGIC.length + SALT_LEN, headerLen);
  const header = data.subarray(0, headerLen);
  const ciphertext = data.subarray(headerLen, data.length - TAG_LEN);
  const authTag = data.subarray(data.length - TAG_LEN);

  const { encryptionKey } = deriveBackupKeys(masterKey, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
  decipher.setAAD(header);
  decipher.setAuthTag(authTag);

  let plaintext: Buffer;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err: any) {
    throw new Error(`[DECRYPT FAILED: AUTHENTICATION ERROR] Wrong key or tampered archive: ${err?.message}`);
  }

  const tmpPath = `${dstPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'w', 0o600);
    fs.writeFileSync(fd, plaintext);
    try {
      fs.fsyncSync(fd);
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }

  fs.renameSync(tmpPath, dstPath);
  return { salt };
}
