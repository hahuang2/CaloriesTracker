import { useState, useEffect, useCallback } from 'react';
import { apiClient, type DailyCalorie } from '../api/client';

type DayRange = 7 | 14 | 30;

function getUserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function formatDate(dateStr: string): string {
  const [, month, day] = dateStr.split('-');
  return `${month}/${day}`;
}

export function CalorieBarChart() {
  const [days, setDays] = useState<DayRange>(7);
  const [history, setHistory] = useState<DailyCalorie[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHistory = useCallback(async (range: DayRange) => {
    setIsLoading(true);
    setError(null);
    try {
      const timezone = getUserTimezone();
      const data = await apiClient.getCalorieHistory(range, timezone);
      setHistory(data);
    } catch {
      setError('Could not load calorie history');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHistory(days);
  }, [days, fetchHistory]);

  const handleRangeChange = (range: DayRange) => {
    setDays(range);
  };

  const maxCalories = Math.max(...history.map((d) => d.totalCalories), 0);
  const allZero = history.length > 0 && history.every((d) => d.totalCalories === 0);

  return (
    <div className="calorie-bar-chart" data-testid="calorie-bar-chart">
      <div className="calorie-bar-chart__header">
        <h2>Calorie History</h2>
        <div className="calorie-bar-chart__range-selector" data-testid="range-selector">
          {([7, 14, 30] as DayRange[]).map((range) => (
            <button
              key={range}
              className={`calorie-bar-chart__range-btn${days === range ? ' calorie-bar-chart__range-btn--active' : ''}`}
              onClick={() => handleRangeChange(range)}
              data-testid={`range-btn-${range}`}
              aria-pressed={days === range}
            >
              {range}d
            </button>
          ))}
        </div>
      </div>

      {isLoading && (
        <div className="calorie-bar-chart__loading" data-testid="chart-loading">
          <p>Loading chart data...</p>
        </div>
      )}

      {error && !isLoading && (
        <div className="calorie-bar-chart__error" data-testid="chart-error">
          <p>{error}</p>
        </div>
      )}

      {!isLoading && !error && allZero && (
        <div className="calorie-bar-chart__empty" data-testid="chart-empty">
          <p>No meals logged in this period</p>
        </div>
      )}

      {!isLoading && !error && !allZero && history.length > 0 && (
        <div className="calorie-bar-chart__chart" data-testid="chart-bars">
          {history.map((day) => {
            const heightPercent = maxCalories > 0
              ? Math.max((day.totalCalories / maxCalories) * 100, day.totalCalories > 0 ? 2 : 1)
              : 1;

            return (
              <div key={day.date} className="calorie-bar-chart__bar-container" data-testid={`bar-${day.date}`}>
                <span className="calorie-bar-chart__bar-value">
                  {day.totalCalories}
                </span>
                <div
                  className={`calorie-bar-chart__bar${day.totalCalories === 0 ? ' calorie-bar-chart__bar--zero' : ''}`}
                  style={{ height: `${heightPercent}%` }}
                  title={`${day.totalCalories} kcal`}
                  role="img"
                  aria-label={`${formatDate(day.date)}: ${day.totalCalories} kcal`}
                />
                <span className="calorie-bar-chart__bar-label">
                  {formatDate(day.date)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default CalorieBarChart;
