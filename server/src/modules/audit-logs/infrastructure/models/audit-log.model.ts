/**
 * @file audit-log.model.ts
 * @layer Infrastructure › Models
 */

import { Schema, model, Document } from 'mongoose';
import { baseSchemaOptions } from '@core/infrastructure/database/mongoose/base.schema';

export interface IAuditLogDocument extends Document {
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
  createdAt: Date;
  updatedAt: Date;
}

const auditLogSchema = new Schema<IAuditLogDocument>(
  {
    actorId: { type: String, required: true },
    actorRole: { type: String, required: true },
    actorName: { type: String, default: null },
    actorEmail: { type: String, default: null },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String, required: true },
    description: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: null },
    outboxEventId: { type: String, required: false },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  {
    ...(baseSchemaOptions as any),
    collection: 'audit_logs',
  }
);

// Indexes optimized for query patterns
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ actorRole: 1, createdAt: -1 });
auditLogSchema.index({ actorName: 1 });
auditLogSchema.index({ actorEmail: 1 });
auditLogSchema.index(
  { outboxEventId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      outboxEventId: { $type: 'string' },
    },
  }
);

export const AuditLogModel = model<IAuditLogDocument>('AuditLog', auditLogSchema);
