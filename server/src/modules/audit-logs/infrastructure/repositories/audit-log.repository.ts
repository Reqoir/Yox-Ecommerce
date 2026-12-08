/**
 * @file audit-log.repository.ts
 * @layer Infrastructure › Repositories
 */

import { Types } from 'mongoose';
import { IAuditLogRepository, AuditLogFilter, PaginatedAuditLogs } from '../../domain/repositories/audit-log.repository.interface';
import { AuditLog } from '../../domain/entities/audit-log.entity';
import { AuditLogModel, IAuditLogDocument } from '../models/audit-log.model';
import { escapeRegex } from '@shared/utils/validation.helper';

export class AuditLogRepository implements IAuditLogRepository {
  private toDomain(doc: IAuditLogDocument): AuditLog {
    const data = doc.toObject ? doc.toObject() : doc;
    return AuditLog.reconstitute({
      id: doc._id ? doc._id.toString() : data.id || '',
      actorId: data.actorId,
      actorRole: data.actorRole,
      actorName: data.actorName || null,
      actorEmail: data.actorEmail || null,
      action: data.action,
      resourceType: data.resourceType,
      resourceId: data.resourceId,
      description: data.description,
      metadata: data.metadata,
      outboxEventId: data.outboxEventId || data.metadata?.outboxEventId || null,
      before: data.before,
      after: data.after,
      ipAddress: data.ipAddress,
      userAgent: data.userAgent,
      createdAt: data.createdAt || new Date(),
      updatedAt: data.updatedAt || new Date(),
    });
  }

  async save(auditLog: AuditLog): Promise<AuditLog> {
    const data = auditLog.toJSON() as any;
    const rawOutboxId = data.outboxEventId || data.metadata?.outboxEventId;
    const outboxEventId =
      typeof rawOutboxId === 'string' && rawOutboxId.trim().length > 0
        ? rawOutboxId.trim()
        : undefined;

    try {
      const created = await AuditLogModel.create({
        actorId: data.actorId,
        actorRole: data.actorRole,
        actorName: data.actorName || null,
        actorEmail: data.actorEmail || null,
        action: data.action,
        resourceType: data.resourceType,
        resourceId: data.resourceId,
        description: data.description,
        metadata: data.metadata || null,
        ...(outboxEventId ? { outboxEventId } : {}),
        before: data.before || null,
        after: data.after || null,
        ipAddress: data.ipAddress || null,
        userAgent: data.userAgent || null,
      });
      return this.toDomain(created);
    } catch (err: any) {
      if (err?.code === 11000 && outboxEventId) {
        const existingDoc = await AuditLogModel.findOne({
          $or: [
            { outboxEventId },
            { 'metadata.outboxEventId': outboxEventId },
          ],
        }).exec();

        if (existingDoc) {
          // Verify that the duplicate document matches the immutable event identity
          const isMatch =
            existingDoc.action === data.action &&
            existingDoc.resourceType === data.resourceType &&
            existingDoc.resourceId === data.resourceId &&
            existingDoc.actorId === data.actorId;

          if (isMatch) {
            // Idempotent duplicate delivery confirmed: return existing record safely
            return this.toDomain(existingDoc);
          }
          throw new Error(
            `[AUDIT INTEGRITY VIOLATION] Duplicate key collision on outboxEventId "${outboxEventId}" with mismatched event identity!`
          );
        }
      }
      throw err;
    }
  }

  async findById(id: string): Promise<AuditLog | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await AuditLogModel.findById(id).exec();
    if (!doc) return null;
    return this.toDomain(doc);
  }

  async find(filter: AuditLogFilter): Promise<PaginatedAuditLogs> {
    const page = Math.max(1, filter.page || 1);
    const limit = Math.max(1, Math.min(1000, filter.limit || 20));
    const skip = (page - 1) * limit;

    const query: any = {};

    if (filter.actorId) query.actorId = filter.actorId;
    if (filter.actorRole) query.actorRole = filter.actorRole;
    if (filter.action) query.action = filter.action;
    if (filter.resourceType) query.resourceType = filter.resourceType;
    if (filter.resourceId) query.resourceId = filter.resourceId;

    const isValidDate = (d?: any) =>
      d && ((d instanceof Date && !isNaN(d.getTime())) || (typeof d === 'string' && d.trim() !== '' && !isNaN(new Date(d).getTime())));

    if (isValidDate(filter.dateFrom) || isValidDate(filter.dateTo)) {
      query.createdAt = {};
      if (isValidDate(filter.dateFrom)) query.createdAt.$gte = new Date(filter.dateFrom!);
      if (isValidDate(filter.dateTo)) {
        const rawDateTo: unknown = filter.dateTo;
        const end = new Date(rawDateTo as string | Date);
        if (typeof rawDateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDateTo.trim())) {
          end.setUTCHours(23, 59, 59, 999);
        }
        query.createdAt.$lte = end;
      }
    }

    if (filter.search && filter.search.trim() !== '') {
      const safeSearch = escapeRegex(filter.search.trim().slice(0, 100));
      const searchRegex = new RegExp(safeSearch, 'i');
      query.$or = [
        { description: searchRegex },
        { resourceId: searchRegex },
        { resourceType: searchRegex },
        { actorId: searchRegex },
        { actorName: searchRegex },
        { actorEmail: searchRegex },
      ];
    }

    const [docs, total] = await Promise.all([
      AuditLogModel.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).exec(),
      AuditLogModel.countDocuments(query).exec(),
    ]);

    return {
      data: docs.map((doc) => this.toDomain(doc)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async findByResource(resourceType: string, resourceId: string): Promise<AuditLog[]> {
    const docs = await AuditLogModel.find({ resourceType, resourceId })
      .sort({ createdAt: -1 })
      .limit(100)
      .exec();
    return docs.map((doc) => this.toDomain(doc));
  }
}
