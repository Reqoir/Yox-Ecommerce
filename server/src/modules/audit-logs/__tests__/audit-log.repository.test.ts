import mongoose from 'mongoose';
import { AuditLogRepository } from '../infrastructure/repositories/audit-log.repository';
import { AuditLogModel } from '../infrastructure/models/audit-log.model';
import { AuditLog } from '../domain/entities/audit-log.entity';
import { migrateAuditOutboxIndex } from '../infrastructure/migrations/migrate-audit-outbox-index';

describe('AuditLogRepository Index, Idempotency & Security Tests', () => {
  let repo: AuditLogRepository;

  beforeEach(() => {
    repo = new AuditLogRepository();
    jest.restoreAllMocks();
  });

  it('SCHEMA DESIGN: outboxEventId has no default null and uses partial unique index on string type', () => {
    const outboxPath = AuditLogModel.schema.path('outboxEventId') as any;
    expect(outboxPath).toBeDefined();
    expect(outboxPath.options.default).toBeUndefined();

    const indexes = AuditLogModel.schema.indexes();
    const outboxIndex = indexes.find(([fields]) => fields.outboxEventId === 1);
    expect(outboxIndex).toBeDefined();
    expect(outboxIndex![1]).toEqual(
      expect.objectContaining({
        unique: true,
        partialFilterExpression: { outboxEventId: { $type: 'string' } },
      })
    );
  });

  it('NO NULL POLLUTION: ordinary audit records omit outboxEventId when saving', async () => {
    const createSpy = jest.spyOn(AuditLogModel, 'create').mockImplementationOnce(async (doc: any) => ({
      ...doc,
      _id: '507f1f77bcf86cd799439011',
      toObject: () => ({ ...doc, id: '507f1f77bcf86cd799439011' }),
    }) as any);

    const ordinaryLog = AuditLog.create({
      actorId: 'user_1',
      actorRole: 'CUSTOMER',
      action: 'AUTH_LOGIN',
      resourceType: 'AUTH',
      resourceId: 'user_1',
      description: 'Customer login',
    });

    await repo.save(ordinaryLog);

    expect(createSpy).toHaveBeenCalledTimes(1);
    const createdPayload = createSpy.mock.calls[0][0] as any;
    expect(createdPayload).not.toHaveProperty('outboxEventId');
  });

  it('DUPLICATE KEY RECONCILIATION: returns existing record when 11000 matches immutable event identity', async () => {
    const dupErr: any = new Error('E11000 duplicate key error');
    dupErr.code = 11000;
    jest.spyOn(AuditLogModel, 'create').mockRejectedValueOnce(dupErr);

    const existingDoc = {
      _id: '507f1f77bcf86cd799439022',
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_999',
      description: 'Refund processed',
      outboxEventId: 'audit_outbox_dup_001',
      toObject: function () {
        return { ...this, id: this._id };
      },
    };

    jest.spyOn(AuditLogModel, 'findOne').mockReturnValueOnce({
      exec: jest.fn().mockResolvedValueOnce(existingDoc),
    } as any);

    const log = AuditLog.reconstitute({
      id: '',
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_999',
      description: 'Refund processed',
      outboxEventId: 'audit_outbox_dup_001',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await repo.save(log);
    expect(result.id).toBe('507f1f77bcf86cd799439022');
    expect(result.outboxEventId).toBe('audit_outbox_dup_001');
  });

  it('DUPLICATE KEY INTEGRITY: rejects 11000 collision if immutable event identity mismatches', async () => {
    const dupErr: any = new Error('E11000 duplicate key error');
    dupErr.code = 11000;
    jest.spyOn(AuditLogModel, 'create').mockRejectedValueOnce(dupErr);

    const mismatchedDoc = {
      _id: '507f1f77bcf86cd799439033',
      actorId: 'admin_2',
      actorRole: 'ADMIN',
      action: 'ROLE_DELETED', // Mismatched action!
      resourceType: 'ROLE',
      resourceId: 'role_999',
      description: 'Different event',
      outboxEventId: 'audit_outbox_collision_001',
    };

    jest.spyOn(AuditLogModel, 'findOne').mockReturnValueOnce({
      exec: jest.fn().mockResolvedValueOnce(mismatchedDoc),
    } as any);

    const log = AuditLog.reconstitute({
      id: '',
      actorId: 'admin_1',
      actorRole: 'ADMIN',
      action: 'REFUND_PROCESSED',
      resourceType: 'PAYMENT',
      resourceId: 'rfnd_999',
      description: 'Refund processed',
      outboxEventId: 'audit_outbox_collision_001',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(repo.save(log)).rejects.toThrow('[AUDIT INTEGRITY VIOLATION]');
  });

  it('REDOS PROTECTION: find() escapes regex metacharacters in search filter', async () => {
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValueOnce([]),
    };
    const findSpy = jest.spyOn(AuditLogModel, 'find').mockReturnValueOnce(findChain as any);
    jest.spyOn(AuditLogModel, 'countDocuments').mockReturnValueOnce({
      exec: jest.fn().mockResolvedValueOnce(0),
    } as any);

    await repo.find({ search: '(a+)+$' });

    expect(findSpy).toHaveBeenCalledTimes(1);
    const queryArg = (findSpy.mock.calls as any[])[0][0];
    const compiledRegex = queryArg.$or[0].description as RegExp;
    expect(compiledRegex).toBeInstanceOf(RegExp);
    // Escaped literal string should NOT match 'aaaa' as a regex quantifier
    expect(compiledRegex.test('aaaa')).toBe(false);
    expect(compiledRegex.test('(a+)+$')).toBe(true);
  });

  it('MIGRATION SAFETY: counts explicit BSON nulls, aborts on duplicate string IDs, and keeps legacy index if creation fails', async () => {
    const mockCollection = {
      countDocuments: jest.fn(async (filter: any) => {
        if (filter?.outboxEventId?.$type === 'null') return 42;
        if (filter?.outboxEventId?.$type === 'string') return 3;
        return 100;
      }),
      aggregate: jest.fn().mockReturnValue({
        toArray: jest.fn().mockResolvedValueOnce([{ _id: 'dup_evt_1', count: 2 }]),
      }),
      indexes: jest.fn().mockResolvedValue([{ name: 'outboxEventId_1', key: { outboxEventId: 1 }, unique: true, sparse: true }]),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 42 }),
      createIndex: jest.fn(),
      dropIndex: jest.fn(),
    };

    const originalDb = mongoose.connection.db;
    Object.defineProperty(mongoose.connection, 'db', {
      value: { collection: () => mockCollection },
      configurable: true,
    });

    try {
      // 1. Aborts if duplicate string outboxEventId exists, leaving legacy index untouched
      await expect(migrateAuditOutboxIndex({ dryRun: false })).rejects.toThrow('[MIGRATION ABORTED]');
      expect(mockCollection.dropIndex).not.toHaveBeenCalled();

      // 2. Successful migration unsets explicit BSON nulls, creates partial index, and drops legacy index AFTER verification
      mockCollection.aggregate.mockReturnValue({
        toArray: jest.fn().mockResolvedValueOnce([]),
      });
      mockCollection.indexes
        .mockResolvedValueOnce([{ name: 'outboxEventId_1', key: { outboxEventId: 1 }, unique: true, sparse: true }])
        .mockResolvedValueOnce([
          { name: 'outboxEventId_1', key: { outboxEventId: 1 }, unique: true, sparse: true },
          {
            name: 'outboxEventId_1_partial',
            key: { outboxEventId: 1 },
            unique: true,
            partialFilterExpression: { outboxEventId: { $type: 'string' } },
          },
        ]);

      const res = await migrateAuditOutboxIndex({ dryRun: false });
      expect(res.status).toBe('SUCCESS');
      expect(res.unsetModified).toBe(42);
      expect(res.droppedLegacy).toBe(true);
      expect(mockCollection.updateMany).toHaveBeenCalledWith(
        { outboxEventId: { $type: 'null' } },
        { $unset: { outboxEventId: '' } }
      );
      expect(mockCollection.createIndex).toHaveBeenCalled();
      expect(mockCollection.dropIndex).toHaveBeenCalledWith('outboxEventId_1');
    } finally {
      Object.defineProperty(mongoose.connection, 'db', {
        value: originalDb,
        configurable: true,
      });
    }
  });

  it('MIGRATION EDGE CASES: empty collection, idempotent rerun, interrupted migration, and index failure safety', async () => {
    const originalDb = mongoose.connection.db;

    try {
      // Case A: Empty collection + existing non-standard legacy index name
      const emptyCol = {
        countDocuments: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
        indexes: jest
          .fn()
          .mockResolvedValueOnce([{ name: 'legacy_custom_outbox_idx', key: { outboxEventId: 1 }, unique: true, sparse: true }])
          .mockResolvedValueOnce([
            { name: 'legacy_custom_outbox_idx', key: { outboxEventId: 1 }, unique: true, sparse: true },
            {
              name: 'outboxEventId_1_partial',
              key: { outboxEventId: 1 },
              unique: true,
              partialFilterExpression: { outboxEventId: { $type: 'string' } },
            },
          ]),
        updateMany: jest.fn(),
        createIndex: jest.fn(),
        dropIndex: jest.fn(),
      };
      Object.defineProperty(mongoose.connection, 'db', { value: { collection: () => emptyCol }, configurable: true });
      const resA = await migrateAuditOutboxIndex({ dryRun: false });
      expect(resA.status).toBe('SUCCESS');
      expect(emptyCol.updateMany).not.toHaveBeenCalled();
      expect(emptyCol.dropIndex).toHaveBeenCalledWith('legacy_custom_outbox_idx');

      // Case B: Idempotent rerun when partial index already exists and no legacy index remains
      const rerunCol = {
        countDocuments: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
        indexes: jest.fn().mockResolvedValue([
          {
            name: 'outboxEventId_1_partial',
            key: { outboxEventId: 1 },
            unique: true,
            partialFilterExpression: { outboxEventId: { $type: 'string' } },
          },
        ]),
        updateMany: jest.fn(),
        createIndex: jest.fn(),
        dropIndex: jest.fn(),
      };
      Object.defineProperty(mongoose.connection, 'db', { value: { collection: () => rerunCol }, configurable: true });
      const resB = await migrateAuditOutboxIndex({ dryRun: false });
      expect(resB.status).toBe('SUCCESS');
      expect(rerunCol.createIndex).not.toHaveBeenCalled();
      expect(rerunCol.dropIndex).not.toHaveBeenCalled();

      // Case C: Failure while creating new index preserves legacy index
      const failCreateCol = {
        countDocuments: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
        indexes: jest.fn().mockResolvedValue([{ name: 'outboxEventId_1', key: { outboxEventId: 1 }, unique: true, sparse: true }]),
        updateMany: jest.fn(),
        createIndex: jest.fn().mockRejectedValueOnce(new Error('IndexBuildFailed')),
        dropIndex: jest.fn(),
      };
      Object.defineProperty(mongoose.connection, 'db', { value: { collection: () => failCreateCol }, configurable: true });
      await expect(migrateAuditOutboxIndex({ dryRun: false })).rejects.toThrow('IndexBuildFailed');
      expect(failCreateCol.dropIndex).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(mongoose.connection, 'db', { value: originalDb, configurable: true });
    }
  });
});
