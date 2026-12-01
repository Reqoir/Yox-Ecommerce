import { AuditLogService } from '../application/services/audit-log.service';
import { AuditAction, AuditLog } from '../domain/entities/audit-log.entity';

describe('AuditLogService Unit Tests', () => {
  let mockRepo: any;
  let service: AuditLogService;

  beforeEach(() => {
    mockRepo = {
      save: jest.fn().mockImplementation((log: AuditLog) => Promise.resolve(log)),
      findById: jest.fn(),
      find: jest.fn(),
    };
    service = new AuditLogService(mockRepo);
    service.clearOutbox();
  });

  afterEach(() => {
    if (service) {
      service.clearOutbox();
      service.stopOutboxTimer();
    }
  });

  it('should sanitize sensitive keys (passwords, tokens, cvv, secrets)', () => {
    const raw = {
      username: 'john_doe',
      password: 'SuperSecret123!',
      token: 'jwt.token.string',
      cvv: '123',
      nested: {
        razorpay_secret: 'rzp_secret_key',
        safeField: 'Hello World',
      },
    };

    const sanitized = service.sanitize(raw);

    expect(sanitized.username).toBe('john_doe');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.token).toBe('[REDACTED]');
    expect(sanitized.cvv).toBe('[REDACTED]');
    expect(sanitized.nested.razorpay_secret).toBe('[REDACTED]');
    expect(sanitized.nested.safeField).toBe('Hello World');
  });

  it('should record an audit entry with sanitized before and after payloads', async () => {
    const record = await service.record({
      actorId: 'usr_admin_01',
      actorRole: 'ADMIN',
      action: AuditAction.ORDER_CANCELLED,
      resourceType: 'ORDER',
      resourceId: 'ord_999',
      description: 'Order #YOX-100 cancelled',
      before: { status: 'CONFIRMED', password: '123' },
      after: { status: 'CANCELLED' },
    });

    expect(mockRepo.save).toHaveBeenCalledTimes(1);
    expect(record).not.toBeNull();
    expect(record?.actorId).toBe('usr_admin_01');
    expect(record?.action).toBe('ORDER_CANCELLED');
    expect(record?.before?.['password']).toBe('[REDACTED]');
    expect(record?.before?.['status']).toBe('CONFIRMED');
    expect(record?.after?.['status']).toBe('CANCELLED');
  });

  it('should non-blockingly swallow errors if persistence fails for non-critical action', async () => {
    mockRepo.save.mockRejectedValueOnce(new Error('Database Connection Error'));

    const record = await service.record({
      action: AuditAction.AUTH_LOGIN,
      resourceType: 'AUTH',
      resourceId: 'usr_1',
      description: 'User login attempt',
    });

    expect(record).toBeNull();
  });

  it('should FAIL CLOSED and rethrow error when throwOnError: true is explicitly requested', async () => {
    mockRepo.save.mockRejectedValueOnce(new Error('Critical DB Failure'));

    await expect(
      service.record(
        {
          action: 'REFUND_PROCESSED',
          resourceType: 'PAYMENT',
          resourceId: 'ref_123',
          description: 'Critical refund processed',
        },
        undefined,
        { throwOnError: true }
      )
    ).rejects.toThrow('Critical DB Failure');
  });

  it('should ENQUEUE into durable outbox on DB failure for critical actions without throwing, avoiding duplicate operations', async () => {
    mockRepo.save.mockRejectedValueOnce(new Error('Transient Mongo Disconnect'));

    const record = await service.record({
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_razorpay_999',
      description: 'Critical financial refund',
    });

    expect(record).not.toBeNull();
    expect((record as any)._isOutboxQueued).toBe(true);
    expect(service.getOutboxCount()).toBe(1);

    const outboxEntries = service.getOutboxEntries();
    expect(outboxEntries[0].auditLog.action).toBe('REFUND_PROCESSED');
    expect(outboxEntries[0].lastError).toBe('Transient Mongo Disconnect');
  });

  it('should successfully FLUSH queued outbox audit records once database connectivity is restored', async () => {
    mockRepo.save.mockRejectedValueOnce(new Error('Connection Dropped'));

    // Step 1: Record fails, queued to outbox
    await service.record({
      action: 'ADMIN_PHONE_CHANGE_COMPLETED',
      resourceType: 'USER',
      resourceId: 'usr_admin_01',
      description: 'Admin phone update',
    });
    expect(service.getOutboxCount()).toBe(1);

    // Step 2: Database recovers
    mockRepo.save.mockImplementationOnce((log: AuditLog) => Promise.resolve(log));

    // Step 3: Flush outbox
    const flushResult = await service.flushOutbox();
    expect(flushResult.flushed).toBe(1);
    expect(flushResult.remaining).toBe(0);
    expect(service.getOutboxCount()).toBe(0);
  });

  it('should support recordCritical method with throwOnError: true', async () => {
    mockRepo.save.mockRejectedValueOnce(new Error('Write Timeout'));

    await expect(
      service.recordCritical(
        {
          action: 'ADMIN_PHONE_CHANGED',
          resourceType: 'USER',
          resourceId: 'admin_1',
          description: 'Admin phone transferred',
        },
        undefined,
        { throwOnError: true }
      )
    ).rejects.toThrow('Write Timeout');
  });

  it('should successfully record critical audit log when repository succeeds', async () => {
    const record = await service.recordCritical({
      action: 'ADMIN_PHONE_CHANGED',
      resourceType: 'USER',
      resourceId: 'admin_1',
      description: 'Admin phone transferred',
    });

    expect(record).not.toBeNull();
    expect(record.action).toBe('ADMIN_PHONE_CHANGED');
  });
});
