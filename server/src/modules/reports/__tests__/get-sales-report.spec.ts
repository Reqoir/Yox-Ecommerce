import { GetSalesReportUseCase } from '../application/use-cases/get-sales-report.use-case';
import { OrderModel } from '../../orders/infrastructure/models/order.model';

// Mock OrderModel so tests do not need a real MongoDB connection.
jest.mock('../../orders/infrastructure/models/order.model', () => ({
  OrderModel: { aggregate: jest.fn() },
}));

const mockAggregate = OrderModel.aggregate as jest.Mock;

/** Default happy-path aggregation results. */
const SUMMARY_RESULT = [
  {
    grossRevenue: 10000,
    netRevenue: 8000,
    totalOrders: 5,
    netOrdersCount: 4,
    totalTax: 1440,
    totalShipping: 400,
    totalDiscounts: 200,
  },
];

const STATUS_RESULT = [
  { _id: 'PLACED', count: 2, totalRevenue: 4000 },
  { _id: 'DELIVERED', count: 2, totalRevenue: 4000 },
  { _id: 'CANCELLED', count: 1, totalRevenue: 2000 },
];

const PAYMENT_RESULT = [
  { _id: 'COD', count: 3, totalRevenue: 6000 },
  { _id: 'RAZORPAY', count: 1, totalRevenue: 2000 },
];

const TIME_RESULT = [
  { _id: '2026-11-09', revenue: 4000, ordersCount: 2 },
  { _id: '2026-11-10', revenue: 4000, ordersCount: 2 },
];

/** Wire up mock to return four sequential results. */
function setupMocks(
  summary = SUMMARY_RESULT,
  status = STATUS_RESULT,
  payment = PAYMENT_RESULT,
  time = TIME_RESULT,
) {
  mockAggregate
    .mockResolvedValueOnce(summary)
    .mockResolvedValueOnce(status)
    .mockResolvedValueOnce(payment)
    .mockResolvedValueOnce(time);
}

describe('GetSalesReportUseCase', () => {
  let useCase: GetSalesReportUseCase;

  beforeEach(() => {
    jest.clearAllMocks();
    useCase = new GetSalesReportUseCase();
  });

  // ── Happy paths ──────────────────────────────────────────────────────────

  it('returns a well-formed sales report for a valid date range', async () => {
    setupMocks();
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09', groupBy: 'day' });

    expect(result.summary.grossRevenue).toBe(10000);
    expect(result.summary.netRevenue).toBe(8000);
    expect(result.summary.totalOrders).toBe(5);
    expect(result.summary.averageOrderValue).toBe(2000);
    expect(result.summary.totalTax).toBe(1440);
    expect(result.summary.totalShipping).toBe(400);
    expect(result.summary.totalDiscounts).toBe(200);

    expect(result.statusBreakdown).toHaveLength(3);
    expect(result.statusBreakdown[0]).toEqual({ orderStatus: 'PLACED', count: 2, totalRevenue: 4000 });

    expect(result.paymentMethodBreakdown).toHaveLength(2);
    expect(result.paymentMethodBreakdown[0]).toEqual({ paymentMethod: 'COD', count: 3, totalRevenue: 6000 });

    expect(result.timeSeries).toHaveLength(2);
    expect(result.timeSeries[0]).toEqual({ period: '2026-11-09', revenue: 4000, ordersCount: 2, averageOrderValue: 2000 });
  });

  it('uses $not/$in aggregation expressions, not $nin, in the summary pipeline', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    // The first aggregate call is the summary aggregation.
    const summaryPipeline = mockAggregate.mock.calls[0][0] as unknown[];
    const groupStage = summaryPipeline.find((s: any) => '$group' in s) as any;

    // $nin must NOT appear anywhere in the group stage — it is not a valid aggregation expression.
    const groupJSON = JSON.stringify(groupStage);
    expect(groupJSON).not.toContain('"$nin"');

    // $not/$in must be present instead.
    expect(groupJSON).toContain('"$not"');
    expect(groupJSON).toContain('"$in"');
  });

  it('defaults to the last 30 days when no dates are supplied', async () => {
    setupMocks();
    await useCase.execute({});

    const matchStage = (mockAggregate.mock.calls[0][0] as any[]).find((s: any) => '$match' in s)?.$match;
    const gte: Date = matchStage?.createdAt?.$gte;
    expect(gte).toBeInstanceOf(Date);
    const diffDays = (Date.now() - gte.getTime()) / (1000 * 60 * 60 * 24);
    // Should be approximately 30 days (allow ±1 for test-clock drift).
    expect(diffDays).toBeGreaterThanOrEqual(29);
    expect(diffDays).toBeLessThanOrEqual(31);
  });

  it('defaults to groupBy=day when groupBy is omitted', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    const timeSeriesPipeline = mockAggregate.mock.calls[3][0] as any[];
    const groupStage = timeSeriesPipeline.find((s: any) => '$group' in s)?.$group;
    const dateFormat = groupStage?._id?.$dateToString?.format;
    expect(dateFormat).toBe('%Y-%m-%d');
  });

  it('uses the correct $dateToString format for monthly grouping', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-01', endDate: '2026-12-09', groupBy: 'month' });

    const timeSeriesPipeline = mockAggregate.mock.calls[3][0] as any[];
    const groupStage = timeSeriesPipeline.find((s: any) => '$group' in s)?.$group;
    expect(groupStage?._id?.$dateToString?.format).toBe('%Y-%m');
  });

  it('uses the correct $dateToString format for weekly grouping', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-01', endDate: '2026-12-09', groupBy: 'week' });

    const timeSeriesPipeline = mockAggregate.mock.calls[3][0] as any[];
    const groupStage = timeSeriesPipeline.find((s: any) => '$group' in s)?.$group;
    expect(groupStage?._id?.$dateToString?.format).toBe('%Y-W%V');
  });

  it('computes averageOrderValue correctly', async () => {
    setupMocks([{ grossRevenue: 9000, netRevenue: 6000, totalOrders: 3, netOrdersCount: 3, totalTax: 0, totalShipping: 0, totalDiscounts: 0 }]);
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });
    expect(result.summary.averageOrderValue).toBe(2000);
  });

  it('sets averageOrderValue to 0 when netOrdersCount is 0', async () => {
    setupMocks([{ grossRevenue: 0, netRevenue: 0, totalOrders: 0, netOrdersCount: 0, totalTax: 0, totalShipping: 0, totalDiscounts: 0 }]);
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });
    expect(result.summary.averageOrderValue).toBe(0);
  });

  it('calculates timeSeries averageOrderValue per period', async () => {
    setupMocks(SUMMARY_RESULT, STATUS_RESULT, PAYMENT_RESULT, [{ _id: '2026-11-09', revenue: 3000, ordersCount: 3 }]);
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });
    expect(result.timeSeries[0].averageOrderValue).toBe(1000);
  });

  // ── Empty result handling ─────────────────────────────────────────────────

  it('returns zero-filled summary when the database returns no orders', async () => {
    setupMocks([], [], [], []);
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    expect(result.summary).toEqual({
      grossRevenue: 0,
      netRevenue: 0,
      totalOrders: 0,
      averageOrderValue: 0,
      totalTax: 0,
      totalShipping: 0,
      totalDiscounts: 0,
    });
    expect(result.statusBreakdown).toEqual([]);
    expect(result.paymentMethodBreakdown).toEqual([]);
    expect(result.timeSeries).toEqual([]);
  });

  it('returns empty timeSeries without throwing when no matching orders exist', async () => {
    setupMocks(SUMMARY_RESULT, STATUS_RESULT, PAYMENT_RESULT, []);
    const result = await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });
    expect(result.timeSeries).toEqual([]);
  });

  // ── Status and payment filtering ─────────────────────────────────────────

  it('excludes cancelled orders from paymentMethodBreakdown match', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    // Third aggregate call is paymentMethod breakdown.
    const paymentPipeline = mockAggregate.mock.calls[2][0] as any[];
    const matchStage = paymentPipeline.find((s: any) => '$match' in s)?.$match;
    expect(matchStage?.orderStatus).toEqual({ $ne: 'CANCELLED' });
  });

  it('excludes cancelled and returned orders from time series match', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    // Fourth aggregate call is time series.
    const timePipeline = mockAggregate.mock.calls[3][0] as any[];
    const matchStage = timePipeline.find((s: any) => '$match' in s)?.$match;
    expect(matchStage?.orderStatus).toEqual({ $nin: ['CANCELLED', 'RETURNED'] });
  });

  it('excludes pending Razorpay orders from all aggregations', async () => {
    setupMocks();
    await useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' });

    // All four pipelines must carry the $nor exclusion.
    for (let i = 0; i < 4; i++) {
      const pipeline = mockAggregate.mock.calls[i][0] as any[];
      const matchStage = pipeline.find((s: any) => '$match' in s)?.$match;
      expect(matchStage?.$nor).toEqual([{ paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' }]);
    }
  });

  // ── Error handling ────────────────────────────────────────────────────────

  it('propagates database errors so the controller can send a 500', async () => {
    mockAggregate.mockRejectedValueOnce(new Error('MongoServerError: connection refused'));
    await expect(useCase.execute({ startDate: '2026-11-09', endDate: '2026-12-09' })).rejects.toThrow(
      'MongoServerError: connection refused',
    );
  });
});
