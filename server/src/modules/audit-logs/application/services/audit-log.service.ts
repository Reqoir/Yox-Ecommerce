/**
 * @file audit-log.service.ts
 * @layer Application › Services
 * @description Centralized audit logging service for recording sanitized business/security actions.
 */

import { Request } from 'express';
import { IAuditLogRepository } from '../../domain/repositories/audit-log.repository.interface';
import { AuditLog, ActorRole } from '../../domain/entities/audit-log.entity';
import { CreateAuditLogDTO } from '../dtos/audit-log.dto';
import { UserModel } from '../../../users/infrastructure/models/user.model';
import {
  PersistentAuditOutbox,
  PersistentOutboxOptions,
} from '../../infrastructure/outbox/persistent-audit-outbox';

export interface AuditOutboxEntry {
  id: string;
  enqueuedAt: number;
  retryCount: number;
  auditLog: AuditLog;
  lastError: string;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'jwt',
  'cvv',
  'cardnumber',
  'creditcard',
  'razorpay_secret',
  'api_secret',
]);

export class AuditLogService {
  private static instance: AuditLogService;
  private readonly persistentOutbox: PersistentAuditOutbox;
  private outboxTimer?: NodeJS.Timeout;

  constructor(
    private readonly auditLogRepo: IAuditLogRepository,
    options?: PersistentOutboxOptions
  ) {
    this.persistentOutbox = new PersistentAuditOutbox(options);
    this.outboxTimer = setInterval(() => {
      this.flushOutbox().catch(() => {});
    }, 30000);
    if (this.outboxTimer && typeof this.outboxTimer.unref === 'function') {
      this.outboxTimer.unref();
    }
  }

  public getPersistentOutbox(): PersistentAuditOutbox {
    return this.persistentOutbox;
  }

  public stopOutboxTimer(): void {
    if (this.outboxTimer) {
      clearInterval(this.outboxTimer);
      this.outboxTimer = undefined;
    }
  }

  public static setInstance(service: AuditLogService): void {
    AuditLogService.instance = service;
  }

  public static getInstance(): AuditLogService | null {
    return AuditLogService.instance || null;
  }

  /**
   * Deeply sanitizes objects to remove sensitive keys (passwords, tokens, payment secrets).
   */
  public sanitize(data: any): any {
    if (!data || typeof data !== 'object') return data;
    if (Array.isArray(data)) return data.map((item) => this.sanitize(item));

    const sanitized: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      const lowerKey = key.toLowerCase();
      if (SENSITIVE_KEYS.has(lowerKey)) {
        sanitized[key] = '[REDACTED]';
      } else if (value && typeof value === 'object') {
        sanitized[key] = this.sanitize(value);
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }

  /**
   * Helper to extract client IP address safely from Express request.
   */
  public static extractIp(req?: Request): string | null {
    if (!req) return null;
    const xForwardedFor = req.headers['x-forwarded-for'];
    if (typeof xForwardedFor === 'string') {
      return xForwardedFor.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || req.ip || null;
  }

  /**
   * Helper to extract User-Agent string from Express request.
   */
  public static extractUserAgent(req?: Request): string | null {
    if (!req) return null;
    return req.headers['user-agent'] || null;
  }

  /**
   * Set of security-critical and financial actions requiring guaranteed audit persistence.
   */
  public static readonly CRITICAL_ACTIONS = new Set<string>([
    'REFUND_PROCESSED',
    'REFUND_FAILED',
    'ADMIN_PHONE_CHANGED',
    'ADMIN_PHONE_CHANGE_INITIATED',
    'ADMIN_PHONE_CHANGE_COMPLETED',
    'ROLE_CREATED',
    'ROLE_UPDATED',
    'ROLE_DELETED',
    'STAFF_UPDATED',
    'STAFF_CREATED',
    'STAFF_DELETED',
    'USER_SUSPENDED',
    'USER_DEACTIVATED',
    'SECURITY_SETTINGS_UPDATED',
  ]);

  /**
   * Record an audit log entry.
   * - Non-critical actions: failures log warning and return null.
   * - Critical actions:
   *   - If fallbackToOutbox is true (default): on DB failure, enqueues into durable outbox, logs critical recovery alert, and returns the entity with outbox status.
   *   - If throwOnError is true (e.g. pre-mutation security checks): throws error.
   */
  async record(
    dto: CreateAuditLogDTO,
    req?: Request,
    options?: { critical?: boolean; throwOnError?: boolean; fallbackToOutbox?: boolean }
  ): Promise<AuditLog | null> {
    const isCritical = options?.critical ?? AuditLogService.CRITICAL_ACTIONS.has(dto.action);
    const throwOnError = options?.throwOnError ?? false;
    const fallbackToOutbox = options?.fallbackToOutbox ?? true;
    return this.recordInternal(dto, req, isCritical, throwOnError, fallbackToOutbox);
  }

  /**
   * Durably record a critical audit log entry that MUST be persisted.
   * For post-mutation and financial flows, defaults to fallbackToOutbox=true so DB/gateway success
   * is not rolled back or misreported as failure to clients.
   * Set throwOnError: true for pre-mutation checks that require immediate halt.
   */
  async recordCritical(
    dto: CreateAuditLogDTO,
    req?: Request,
    options?: { throwOnError?: boolean; fallbackToOutbox?: boolean }
  ): Promise<AuditLog> {
    const throwOnError = options?.throwOnError ?? false;
    const fallbackToOutbox = options?.fallbackToOutbox ?? true;
    const log = await this.recordInternal(dto, req, true, throwOnError, fallbackToOutbox);
    if (!log) {
      throw new Error(`CRITICAL_AUDIT_FAILURE: Failed to persist mandatory audit log for action "${dto.action}". Operation aborted.`);
    }
    return log;
  }

  /**
   * Internal implementation of audit log recording with outbox resilience.
   */
  private async recordInternal(
    dto: CreateAuditLogDTO,
    req?: Request,
    isCritical: boolean = false,
    throwOnError: boolean = false,
    fallbackToOutbox: boolean = true
  ): Promise<AuditLog | null> {
    try {
      // 1. Resolve Actor Details
      let actorId = dto.actorId;
      let actorRole: ActorRole | string = dto.actorRole || 'SYSTEM';
      let actorName = dto.actorName || null;
      let actorEmail = dto.actorEmail || null;

      if (req && req.user) {
        actorId = actorId || req.user.id;
        actorEmail = actorEmail || req.user.email;
        const emailLower = (req.user.email || '').toLowerCase();
        if (emailLower === 'admin@yox.com') {
          actorRole = 'ADMIN';
        } else if (req.user.role === 'customer') {
          actorRole = 'CUSTOMER';
        } else {
          actorRole = 'STAFF';
        }
      } else if (!actorId) {
        actorId = 'SYSTEM';
        actorRole = 'SYSTEM';
        actorName = 'Automated System';
        actorEmail = null;
      }

      // If actorId is present but actorName or actorEmail is missing, lookup UserModel
      if (actorId && actorId !== 'SYSTEM' && (!actorName || !actorEmail)) {
        try {
          const userDoc = await UserModel.findById(actorId).select('fullName email role').lean();
          if (userDoc) {
            actorName = actorName || userDoc.fullName;
            actorEmail = actorEmail || userDoc.email;
            const emailLower = (userDoc.email || '').toLowerCase();
            if (emailLower === 'admin@yox.com') {
              actorRole = 'ADMIN';
            } else if (actorRole !== 'CUSTOMER') {
              actorRole = 'STAFF';
            }
          }
        } catch {}
      }

      // 2. Resolve IP and User-Agent
      const ipAddress = dto.ipAddress || AuditLogService.extractIp(req);
      const userAgent = dto.userAgent || AuditLogService.extractUserAgent(req);

      // 3. Create AuditLog Domain Entity with Sanitized Payloads
      const auditLog = AuditLog.create({
        actorId: actorId!,
        actorRole: actorRole!,
        actorName,
        actorEmail,
        action: dto.action,
        resourceType: dto.resourceType,
        resourceId: dto.resourceId,
        description: dto.description,
        metadata: dto.metadata ? this.sanitize(dto.metadata) : null,
        before: dto.before ? this.sanitize(dto.before) : null,
        after: dto.after ? this.sanitize(dto.after) : null,
        ipAddress,
        userAgent,
      });

      // 4. Save to Repository with Outbox Fallback
      try {
        return await this.auditLogRepo.save(auditLog);
      } catch (saveError: any) {
        if (isCritical) {
          if (throwOnError) {
            console.error('[AuditLogService CRITICAL Error]', saveError);
            throw saveError;
          }
          if (fallbackToOutbox) {
            try {
              const { id: outboxId } = this.persistentOutbox.enqueue(auditLog, saveError?.message);
              console.error(
                `[CRITICAL AUDIT OUTBOX ENQUEUED] Audit event "${dto.action}" (Resource: ${dto.resourceType} #${dto.resourceId}) could not be saved to MongoDB. Persisted in durable outbox journal [${outboxId}] for reconciliation:`,
                saveError?.message
              );
              (auditLog as any)._isOutboxQueued = true;
              return auditLog;
            } catch (diskErr: any) {
              console.error(
                `[CRITICAL AUDIT STORAGE EXHAUSTION: EVENT NOT DURABLY QUEUED] Both MongoDB and disk outbox journal failed to persist critical audit event "${dto.action}" (Resource: ${dto.resourceType} #${dto.resourceId}). Disk error: ${diskErr?.message}. Emergency payload dump:`,
                JSON.stringify(
                  {
                    action: dto.action,
                    resourceType: dto.resourceType,
                    resourceId: dto.resourceId,
                    actorId: dto.actorId,
                    durablyQueued: false,
                    storageFailed: true,
                    error: diskErr?.message,
                    payload: auditLog.toJSON(),
                  },
                  null,
                  2
                )
              );
              (auditLog as any)._isOutboxQueued = false;
              (auditLog as any)._storageFailed = true;
              if (throwOnError) {
                throw diskErr;
              }
              return auditLog;
            }
          }
        }
        console.error('[AuditLogService Error]', saveError);
        return null;
      }
    } catch (error) {
      if (isCritical && throwOnError) {
        console.error('[AuditLogService CRITICAL Error]', error);
        throw error;
      }
      console.error('[AuditLogService Error]', error);
      return null;
    }
  }

  /**
   * Flushes queued audit records from the disk outbox to MongoDB.
   * Can be called by background cron, health checks, or manually upon database reconnect.
   */
  public async flushOutbox(): Promise<{ flushed: number; remaining: number }> {
    return this.persistentOutbox.flush(this.auditLogRepo);
  }

  public getOutboxCount(): number {
    return this.persistentOutbox.getOutboxCount();
  }

  public getOutboxEntries(): AuditOutboxEntry[] {
    const rawEntries = this.persistentOutbox.getOutboxEntries();
    return rawEntries.map((entry) => ({
      id: entry.id,
      enqueuedAt: entry.enqueuedAt,
      retryCount: entry.retryCount,
      auditLog: AuditLog.reconstitute({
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
        before: entry.auditLog.before,
        after: entry.auditLog.after,
        ipAddress: entry.auditLog.ipAddress,
        userAgent: entry.auditLog.userAgent,
        createdAt: entry.auditLog.createdAt ? new Date(entry.auditLog.createdAt) : new Date(),
        updatedAt: entry.auditLog.updatedAt ? new Date(entry.auditLog.updatedAt) : new Date(),
      }),
      lastError: entry.lastError,
    }));
  }

  public getDeadLetterCount(): number {
    return this.persistentOutbox.getDeadLetterCount();
  }

  public getDeadLetterEntries(): any[] {
    return this.persistentOutbox.getDeadLetterEntries();
  }

  public clearOutbox(): void {
    this.persistentOutbox.clearOutbox();
  }
}
