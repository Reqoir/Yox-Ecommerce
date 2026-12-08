import { OrderModel } from '../../../orders/infrastructure/models/order.model';

export interface SalesChartData {
  date: string;
  revenue: number;
}

export class GetSalesChartUseCase {
  async execute(days: number = 30): Promise<SalesChartData[]> {
    const safeDays = Number.isFinite(days) ? Math.min(Math.max(Math.trunc(days), 1), 365) : 30;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - safeDays);

    // Format any UTC timestamp into YYYY-MM-DD in Asia/Kolkata (+05:30) to match $dateToString
    const toIstDateString = (d: Date) => {
      const ist = new Date(d.getTime() + 330 * 60 * 1000);
      return ist.toISOString().split('T')[0];
    };

    // Group by date string (YYYY-MM-DD in IST) excluding cancelled, returned, failed/refunded, and abandoned Razorpay sessions
    const pipeline = [
      {
        $match: {
          createdAt: { $gte: startDate },
          orderStatus: { $nin: ['CANCELLED', 'RETURNED'] },
          paymentStatus: { $nin: ['FAILED', 'REFUNDED'] },
          $nor: [{ paymentMethod: 'RAZORPAY', paymentStatus: 'PENDING' }],
        }
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } },
          revenue: { $sum: "$totalAmount" }
        }
      },
      {
        $sort: { _id: 1 as const }
      }
    ];

    const results = await OrderModel.aggregate(pipeline);

    // Fill in missing dates with zero revenue to ensure the chart looks continuous
    const chartData: SalesChartData[] = [];
    const currentDate = new Date(startDate);
    const endDate = new Date();

    const resultsMap = new Map<string, number>();
    results.forEach(r => resultsMap.set(r._id, r.revenue));

    while (currentDate <= endDate) {
      const dateStr = toIstDateString(currentDate);
      chartData.push({
        date: dateStr,
        revenue: resultsMap.get(dateStr) || 0
      });
      currentDate.setDate(currentDate.getDate() + 1);
    }

    return chartData;
  }
}
