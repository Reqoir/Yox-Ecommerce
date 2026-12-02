#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
export YOX_BACKUP_KEY_PATH="${YOX_BACKUP_KEY_PATH:-/etc/yox-backup/backup.key}"
export YOX_BACKUP_ROOT="${YOX_BACKUP_ROOT:-/var/backups/yox-fashion/mongodb}"
export YOX_BACKUP_DB_NAME="${YOX_BACKUP_DB_NAME:-yox_ecommerce}"

cd "${REPO_ROOT}/server"
exec npx tsx -e "
import 'dotenv/config';
import mongoose from 'mongoose';
import { runEncryptedBackup, applyVerifiedRetention } from '../infrastructure/backup/backup-pipeline';
import { loadAndValidateMasterKey } from '../infrastructure/backup/backup-crypto';
(async () => {
  const mongoUri = process.env.MONGODB_URI;
  const keyPath = process.env.YOX_BACKUP_KEY_PATH!;
  const backupRoot = process.env.YOX_BACKUP_ROOT!;
  const dbName = process.env.YOX_BACKUP_DB_NAME!;
  if (!mongoUri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(mongoUri, { autoIndex: false });
  try {
    const res = await runEncryptedBackup({
      backupRoot,
      mongoUri,
      dbName,
      keyPath,
      db: mongoose.connection.db,
    });
    const key = loadAndValidateMasterKey(keyPath);
    await applyVerifiedRetention({
      backupRoot,
      masterKey: key,
      currentBackupVerified: true,
      retentionDays: 7,
      minVerifiedRetain: 3,
    });
    console.log('BACKUP_OK:', res.archivePath);
  } finally {
    await mongoose.disconnect();
  }
})();
"
