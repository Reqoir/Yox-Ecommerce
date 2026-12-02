/**
 * @file verify-prod-readiness.mjs
 * @description Read-only production readiness verification script for Yox Fashion.
 * Run on the production VPS as the `yox` user:
 *   sudo -u yox node /var/www/yox-ecommerce/server/scripts/verify-prod-readiness.mjs
 *
 * Strictly read-only: performs zero database writes and never prints secrets,
 * connection strings, prefixes, lengths, or hashes.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const resolvePkg = (pkg) =>
  require.resolve(pkg, { paths: [serverRoot, '/var/www/yox-ecommerce/server'] });
const dotenv = require(resolvePkg('dotenv'));
const mongoose = require(resolvePkg('mongoose'));

const ENV_PATH = process.env.YOX_ENV_PATH || '/var/www/yox-ecommerce/server/.env';

function presence(val) {
  return typeof val === 'string' && val.trim().length > 0 ? 'PRESENT' : 'MISSING';
}

function razorpayMode(keyId) {
  if (typeof keyId !== 'string' || keyId.trim().length === 0) return 'MISSING';
  const v = keyId.trim();
  if (v.startsWith('rzp_test_')) return 'TEST MODE';
  if (v.startsWith('rzp_live_')) return 'LIVE MODE';
  return 'UNKNOWN';
}

function pepperValidity(pepper) {
  if (typeof pepper !== 'string' || pepper.trim().length === 0) return 'MISSING';
  const v = pepper.trim();
  return v.length >= 32 && new Set(v).size >= 8 ? 'VALID' : 'INVALID';
}

async function main() {
  if (!fs.existsSync(ENV_PATH)) {
    console.error(JSON.stringify({ error: 'ENV_FILE_NOT_FOUND', path: ENV_PATH }));
    process.exit(1);
  }

  const parsedEnv = dotenv.parse(fs.readFileSync(ENV_PATH, 'utf8'));

  const envReport = {
    NODE_ENV:
      parsedEnv.NODE_ENV === 'production'
        ? 'VALID'
        : presence(parsedEnv.NODE_ENV) === 'MISSING'
          ? 'MISSING'
          : 'INVALID',
    MONGODB_URI: presence(parsedEnv.MONGODB_URI),
    REDIS_PASSWORD: presence(parsedEnv.REDIS_PASSWORD),
    JWT_RESET_SECRET: presence(parsedEnv.JWT_RESET_SECRET),
    TOKEN_REPLAY_PEPPER: {
      presence: presence(parsedEnv.TOKEN_REPLAY_PEPPER),
      validity: pepperValidity(parsedEnv.TOKEN_REPLAY_PEPPER),
    },
    AUDIT_OUTBOX_DIR: presence(parsedEnv.AUDIT_OUTBOX_DIR),
    RAZORPAY_KEY_ID: razorpayMode(parsedEnv.RAZORPAY_KEY_ID),
    RAZORPAY_KEY_SECRET: presence(parsedEnv.RAZORPAY_KEY_SECRET),
    RAZORPAY_WEBHOOK_SECRET: presence(parsedEnv.RAZORPAY_WEBHOOK_SECRET),
    MSG91_AUTH_KEY: presence(parsedEnv.MSG91_AUTH_KEY),
    BACKUP_ENCRYPTION_KEY_FILE: presence(parsedEnv.BACKUP_ENCRYPTION_KEY_FILE),
  };

  if (envReport.MONGODB_URI === 'MISSING') {
    console.log(JSON.stringify({ envReport, mongoReport: { status: 'BLOCKED_MISSING_URI' } }, null, 2));
    process.exit(1);
  }

  await mongoose.connect(parsedEnv.MONGODB_URI, {
    autoIndex: false,
    readPreference: 'primary',
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    socketTimeoutMS: 10000,
  });

  try {
    const db = mongoose.connection.db;

    const auditIndexes = await db.collection('audit_logs').indexes();
    const hasOutboxPartial = auditIndexes.some(
      (idx) =>
        idx.unique === true &&
        idx.key &&
        Object.keys(idx.key).length === 1 &&
        idx.key.outboxEventId === 1 &&
        idx.partialFilterExpression?.outboxEventId?.$type === 'string'
    );
    const auditDupGroups = await db
      .collection('audit_logs')
      .aggregate([
        { $match: { outboxEventId: { $type: 'string' } } },
        { $group: { _id: '$outboxEventId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $count: 'duplicateGroups' },
      ])
      .toArray();

    const refundIndexes = await db.collection('refunds').indexes();
    const hasRefundPartial = refundIndexes.some(
      (idx) =>
        idx.unique === true &&
        idx.key &&
        Object.keys(idx.key).length === 1 &&
        idx.key.returnId === 1 &&
        idx.partialFilterExpression?.returnId?.$type === 'string' &&
        Array.isArray(idx.partialFilterExpression?.status?.$in)
    );
    const refundDupGroups = await db
      .collection('refunds')
      .aggregate([
        {
          $match: {
            returnId: { $type: 'string' },
            status: { $in: ['PENDING', 'PROCESSING', 'COMPLETED'] },
          },
        },
        { $group: { _id: '$returnId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $count: 'duplicateGroups' },
      ])
      .toArray();

    const ordersCol = db.collection('orders');
    const ordersReport = {
      totalOrders: await ordersCol.countDocuments({}),
      missingRefundedAmount: await ordersCol.countDocuments({ refundedAmount: { $exists: false } }),
      missingReservedRefundAmount: await ordersCol.countDocuments({ reservedRefundAmount: { $exists: false } }),
      missingActiveRefundReservations: await ordersCol.countDocuments({
        activeRefundReservations: { $exists: false },
      }),
    };

    const mongoReport = {
      audit_logs: {
        indexNames: auditIndexes.map((i) => i.name),
        hasOutboxEventIdPartialUniqueIndex: hasOutboxPartial,
        duplicateOutboxEventIdGroups: auditDupGroups[0]?.duplicateGroups ?? 0,
      },
      refunds: {
        indexNames: refundIndexes.map((i) => i.name),
        hasReturnIdActivePartialUniqueIndex: hasRefundPartial,
        duplicateActiveReturnIdGroups: refundDupGroups[0]?.duplicateGroups ?? 0,
      },
      orders: ordersReport,
    };

    console.log(JSON.stringify({ envReport, mongoReport }, null, 2));
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ error: err?.name || 'VerificationError' }));
  process.exit(1);
});
