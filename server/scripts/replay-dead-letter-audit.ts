/**
 * @file replay-dead-letter-audit.ts
 * @description Administrative utility for safely inspecting, deduplicating, and replaying dead-letter audit events.
 * Usage:
 *   npx ts-node server/scripts/replay-dead-letter-audit.ts [--dry-run] [--outbox-dir=<path>]
 */

import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { AuditLogModel } from '../src/modules/audit-logs/infrastructure/models/audit-log.model';
import { AuditLog } from '../src/modules/audit-logs/domain/entities/audit-log.entity';

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const customDirArg = process.argv.find((a) => a.startsWith('--outbox-dir='));
  const baseOutboxDir = customDirArg
    ? customDirArg.split('=')[1]
    : process.env.AUDIT_OUTBOX_DIR || path.resolve(process.cwd(), 'data', 'audit-outbox');
  const deadLetterDir = path.join(baseOutboxDir, 'dead-letter');
  const archiveDir = path.join(deadLetterDir, 'archive');

  console.log('=================================================================');
  console.log('YOX FASHION — AUDIT OUTBOX DEAD-LETTER REPLAY & RECONCILIATION');
  console.log('=================================================================');
  console.log(`Outbox Directory:     ${baseOutboxDir}`);
  console.log(`Dead-Letter Directory: ${deadLetterDir}`);
  console.log(`Execution Mode:        ${isDryRun ? 'DRY-RUN (No mutations)' : 'LIVE REPLAY'}`);
  console.log('-----------------------------------------------------------------');

  if (!fs.existsSync(deadLetterDir)) {
    console.log('No dead-letter directory found. Zero records to reconcile.');
    return;
  }

  const files = fs.readdirSync(deadLetterDir).filter((f) => f.endsWith('.json'));
  if (files.length === 0) {
    console.log('Dead-letter queue is completely empty. All audit events healthy.');
    return;
  }

  console.log(`Found ${files.length} dead-letter entry/entries to evaluate.\n`);

  if (!isDryRun && mongoose.connection.readyState !== 1) {
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/yox_ecommerce';
    console.log(`Connecting to MongoDB: ${mongoUri.replace(/:([^:@]+)@/, ':***@')}...`);
    try {
      await mongoose.connect(mongoUri);
      console.log('MongoDB connection established.\n');
    } catch (err: any) {
      console.error(`MongoDB connection failed: ${err?.message}`);
      process.exit(1);
    }
  }

  if (!fs.existsSync(archiveDir) && !isDryRun) {
    fs.mkdirSync(archiveDir, { recursive: true });
  }

  let replayed = 0;
  let deduplicated = 0;
  let corrupted = 0;
  let failed = 0;

  for (const file of files) {
    const filePath = path.join(deadLetterDir, file);
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const entry = JSON.parse(content);
      const eventId = entry.id || file.replace(/\.json$/, '');
      const action = entry.auditLog?.action || 'UNKNOWN_ACTION';

      // Check if already in MongoDB
      let alreadyExists = false;
      if (mongoose.connection.readyState === 1) {
        const existing = await AuditLogModel.findOne({
          $or: [{ outboxEventId: eventId }, { 'metadata.outboxEventId': eventId }],
        }).lean().exec();
        if (existing) {
          const isMatch =
            (existing as any).action === entry.auditLog?.action &&
            (existing as any).resourceType === entry.auditLog?.resourceType &&
            (existing as any).resourceId === entry.auditLog?.resourceId;
          if (isMatch) {
            alreadyExists = true;
          } else {
            console.warn(`[IDENTITY MISMATCH WARNING] Event [${eventId}] exists in MongoDB but action/resource differs!`);
          }
        }
      }

      if (alreadyExists) {
        console.log(`[DEDUPLICATED] Event [${eventId}] (${action}) already exists in MongoDB.`);
        deduplicated += 1;
        if (!isDryRun) {
          fs.renameSync(filePath, path.join(archiveDir, file));
        }
      } else {
        console.log(`[REPLAYING] Event [${eventId}] (${action}) missing in MongoDB. Inserting...`);
        if (!isDryRun) {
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
            outboxEventId: eventId,
            before: entry.auditLog.before,
            after: entry.auditLog.after,
            ipAddress: entry.auditLog.ipAddress,
            userAgent: entry.auditLog.userAgent,
            createdAt: entry.auditLog.createdAt ? new Date(entry.auditLog.createdAt) : new Date(),
            updatedAt: entry.auditLog.updatedAt ? new Date(entry.auditLog.updatedAt) : new Date(),
          });

          await AuditLogModel.create({
            actorId: auditLog.actorId,
            actorRole: auditLog.actorRole,
            actorName: auditLog.actorName,
            actorEmail: auditLog.actorEmail,
            action: auditLog.action,
            resourceType: auditLog.resourceType,
            resourceId: auditLog.resourceId,
            description: auditLog.description,
            metadata: auditLog.metadata,
            outboxEventId: eventId,
            before: auditLog.before,
            after: auditLog.after,
            ipAddress: auditLog.ipAddress,
            userAgent: auditLog.userAgent,
          });

          fs.renameSync(filePath, path.join(archiveDir, file));
        }
        replayed += 1;
      }
    } catch (err: any) {
      if (err instanceof SyntaxError) {
        console.error(`[CORRUPT ENTRY] File [${file}] contains invalid JSON.`);
        corrupted += 1;
      } else {
        console.error(`[ERROR] Failed to replay file [${file}]: ${err?.message}`);
        failed += 1;
      }
    }
  }

  console.log('\n=================================================================');
  console.log('REPLAY EXECUTION SUMMARY');
  console.log('=================================================================');
  console.log(`Total Evaluated: ${files.length}`);
  console.log(`Replayed to DB:  ${replayed}`);
  console.log(`Deduplicated:    ${deduplicated}`);
  console.log(`Corrupted Files: ${corrupted}`);
  console.log(`Failed Replays:  ${failed}`);
  console.log('=================================================================');

  if (mongoose.connection.readyState === 1) {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal replay error:', err);
    process.exit(1);
  });
}
