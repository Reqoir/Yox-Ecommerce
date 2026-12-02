#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
export YOX_BACKUP_KEY_PATH="${YOX_BACKUP_KEY_PATH:-/etc/yox-backup/backup.key}"
export YOX_BACKUP_ROOT="${YOX_BACKUP_ROOT:-/var/backups/yox-fashion/mongodb}"
export YOX_BACKUP_SCRATCH="${YOX_BACKUP_SCRATCH:-/var/backups/yox-fashion/mongodb/tmp}"
export YOX_BACKUP_DB_NAME="${YOX_BACKUP_DB_NAME:-yox_ecommerce}"

cd "${REPO_ROOT}/server"
exec npx tsx -e "
import 'dotenv/config';
import mongoose from 'mongoose';
import { runBackupWorkflowWithVerifiedRetention } from '../infrastructure/backup/backup-pipeline';
import { verifyIsolatedRestore } from '../infrastructure/backup/restore-verifier';
(async () => {
  const mongoUri = process.env.MONGODB_URI;
  const keyPath = process.env.YOX_BACKUP_KEY_PATH!;
  const backupRoot = process.env.YOX_BACKUP_ROOT!;
  const scratchRoot = process.env.YOX_BACKUP_SCRATCH!;
  const dbName = process.env.YOX_BACKUP_DB_NAME!;
  if (!mongoUri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(mongoUri, { autoIndex: false });
  try {
    const workflow = await runBackupWorkflowWithVerifiedRetention({
      backupRoot,
      mongoUri,
      dbName,
      keyPath,
      db: mongoose.connection.db,
      retentionDays: 7,
      minVerifiedRetain: 3,
      verifyRestore: (backup) =>
        verifyIsolatedRestore({
          archivePath: backup.archivePath,
          manifestPath: backup.manifestPath,
          keyPath,
          dbName,
          scratchRoot,
          port: 27018,
        }),
    });
    console.log('BACKUP_VERIFIED_OK:', workflow.backup.archivePath);
  } finally {
    await mongoose.disconnect();
  }
})();
"
