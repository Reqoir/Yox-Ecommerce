#!/usr/bin/env bash
set -euo pipefail

ARCHIVE_PATH="${1:?Usage: yox-restore-verify.sh <archive.gz.enc> <manifest.json>}"
MANIFEST_PATH="${2:?Usage: yox-restore-verify.sh <archive.gz.enc> <manifest.json>}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
export YOX_BACKUP_KEY_PATH="${YOX_BACKUP_KEY_PATH:-/etc/yox-backup/backup.key}"
export YOX_BACKUP_SCRATCH="${YOX_BACKUP_SCRATCH:-/var/backups/yox-fashion/mongodb/tmp}"
export YOX_BACKUP_DB_NAME="${YOX_BACKUP_DB_NAME:-yox_ecommerce}"
export YOX_RESTORE_ARCHIVE="$ARCHIVE_PATH"
export YOX_RESTORE_MANIFEST="$MANIFEST_PATH"

cd "${REPO_ROOT}/server"
exec npx tsx -e "
import { verifyIsolatedRestore } from '../infrastructure/backup/restore-verifier';
(async () => {
  const res = await verifyIsolatedRestore({
    archivePath: process.env.YOX_RESTORE_ARCHIVE!,
    manifestPath: process.env.YOX_RESTORE_MANIFEST!,
    keyPath: process.env.YOX_BACKUP_KEY_PATH!,
    dbName: process.env.YOX_BACKUP_DB_NAME!,
    scratchRoot: process.env.YOX_BACKUP_SCRATCH!,
    port: 27018,
  });
  console.log('RESTORE_VERIFIED:', res);
})();
"
