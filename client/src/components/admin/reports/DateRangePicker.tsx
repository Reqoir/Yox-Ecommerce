'use client';

import { Calendar, Filter } from 'lucide-react';
import { subDays, format } from 'date-fns';

interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  groupBy: 'day' | 'week' | 'month';
  onDateChange: (start: string, end: string) => void;
  onGroupByChange: (group: 'day' | 'week' | 'month') => void;
}

export function DateRangePicker({
  startDate,
  endDate,
  groupBy,
  onDateChange,
  onGroupByChange,
}: DateRangePickerProps) {
  const handlePreset = (days: number) => {
    const end = new Date();
    const start = subDays(end, days);
    onDateChange(format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd'));
  };

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const activeDaysPreset =
    endDate === todayStr
      ? ([7, 30, 90, 365].find((d) => format(subDays(new Date(), d), 'yyyy-MM-dd') === startDate) ?? null)
      : null;

  return (
    <div className="flex flex-wrap items-center gap-3 bg-card p-4 rounded-xl border shadow-sm">
      <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <Calendar className="h-4 w-4 text-primary" />
        <span>Period:</span>
      </div>

      <div className="flex items-center gap-1.5 bg-muted/60 p-1 rounded-lg">
        {[
          { days: 7, label: 'Last 7d' },
          { days: 30, label: 'Last 30d' },
          { days: 90, label: 'Last 90d' },
          { days: 365, label: '1 Year' },
        ].map((preset) => (
          <button
            key={preset.days}
            type="button"
            onClick={() => handlePreset(preset.days)}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
              activeDaysPreset === preset.days
                ? 'bg-background text-foreground shadow-xs font-semibold'
                : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 text-sm ml-auto">
        <div className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground">From:</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => onDateChange(e.target.value, endDate)}
            className="border rounded-md px-2 py-1 text-xs bg-background focus:ring-1 focus:ring-primary outline-hidden"
          />
        </div>
        <div className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground">To:</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => onDateChange(startDate, e.target.value)}
            className="border rounded-md px-2 py-1 text-xs bg-background focus:ring-1 focus:ring-primary outline-hidden"
          />
        </div>

        <div className="flex items-center gap-1.5 ml-2 border-l pl-3">
          <Filter className="h-3.5 w-3.5 text-muted-foreground" />
          <select
            value={groupBy}
            onChange={(e) => onGroupByChange(e.target.value as any)}
            className="border rounded-md px-2 py-1 text-xs bg-background focus:ring-1 focus:ring-primary outline-hidden"
          >
            <option value="day">By Day</option>
            <option value="week">By Week</option>
            <option value="month">By Month</option>
          </select>
        </div>
      </div>
    </div>
  );
}
