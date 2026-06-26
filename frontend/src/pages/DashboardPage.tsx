import { useState, useEffect, useCallback } from 'react';
import { apiClient, type DailySummary, type MealEntry } from '../api/client';
import { useDashboardRefresh } from '../contexts/DashboardContext';
import { MacroBreakdownChart } from '../components/MacroBreakdownChart';
import { CalorieBarChart } from '../components/CalorieBarChart';

function getLocalDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getUserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Returns a color based on progress percentage:
 * - Grey: no goal set (null)
 * - Green: 80-110% (on track)
 * - Yellow: 50-79% (needs attention)
 * - Red: over 110% (exceeded) or under 50% at end of day
 */
function getProgressColor(percent: number | null | undefined): string {
  if (percent == null) return '#6c757d'; // grey — no goal
  if (percent >= 80 && percent <= 110) return '#28a745'; // green — on track
  if (percent >= 50 && percent < 80) return '#ffc107'; // yellow — needs more
  if (percent > 110) return '#dc3545'; // red — exceeded
  return '#6c757d'; // grey — too low
}

function getProgressLabel(percent: number | null | undefined): string {
  if (percent == null) return 'No goal set';
  if (percent >= 80 && percent <= 110) return '✓ On track';
  if (percent >= 50 && percent < 80) return '⚠ Needs more';
  if (percent > 110) return '⚠ Exceeded';
  return 'Low intake';
}

interface NutrientCardProps {
  label: string;
  value: number;
  unit: string;
  progressPercent?: number | null;
}

function NutrientCard({ label, value, unit, progressPercent }: NutrientCardProps) {
  const color = getProgressColor(progressPercent);
  const statusLabel = progressPercent != null ? getProgressLabel(progressPercent) : null;

  return (
    <div className="nutrient-card" data-testid={`nutrient-${label.toLowerCase()}`} style={{ borderTop: `3px solid ${color}` }}>
      <h3 className="nutrient-card__label">{label}</h3>
      <p className="nutrient-card__value">
        <span className="nutrient-card__number">{value}</span>
        <span className="nutrient-card__unit">{unit}</span>
      </p>
      {progressPercent != null && (
        <div className="nutrient-card__progress" data-testid={`progress-${label.toLowerCase()}`}>
          <div className="nutrient-card__progress-bar">
            <div
              className="nutrient-card__progress-fill"
              style={{ width: `${Math.min(progressPercent, 100)}%`, background: color }}
            />
          </div>
          <span className="nutrient-card__progress-text" style={{ color }}>
            {progressPercent}% — {statusLabel}
          </span>
        </div>
      )}
      {progressPercent == null && (
        <span className="nutrient-card__no-goal">No goal set</span>
      )}
    </div>
  );
}

export function DashboardPage() {
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [todayMeals, setTodayMeals] = useState<MealEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isClearing, setIsClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { onRefresh, triggerRefresh } = useDashboardRefresh();

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const date = getLocalDateString();
      const timezone = getUserTimezone();
      const [summaryData, mealsData] = await Promise.all([
        apiClient.getDailySummary(date, timezone),
        // Use a 2-day UTC range to ensure we capture today's meals regardless of timezone offset
        apiClient.getMealHistory(
          `${date}T00:00:00.000Z`,
          new Date(new Date(`${date}T00:00:00.000Z`).getTime() + 48 * 60 * 60 * 1000).toISOString()
        ).catch(() => [] as MealEntry[]),
      ]);
      setSummary(summaryData);
      // Filter to only show meals from today in user's timezone
      const todayFiltered = mealsData.filter((meal) => {
        const mealDate = new Date(meal.timestamp).toLocaleDateString('en-CA', { timeZone: timezone });
        return mealDate === date;
      });
      setTodayMeals(todayFiltered);
    } catch {
      setError('Could not load nutritional data');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const unsubscribe = onRefresh(() => {
      fetchData();
    });
    return unsubscribe;
  }, [onRefresh, fetchData]);

  async function handleDeleteMeal(mealId: string) {
    try {
      await apiClient.deleteMeal(mealId);
      setTodayMeals((prev) => prev.filter((m) => m.id !== mealId));
      triggerRefresh();
    } catch {
      // silently fail — meal will reappear on next refresh
    }
  }

  async function handleClearAll() {
    if (!window.confirm('Delete all meals logged today? This cannot be undone.')) return;
    setIsClearing(true);
    try {
      await Promise.all(todayMeals.map((meal) => apiClient.deleteMeal(meal.id)));
      setTodayMeals([]);
      triggerRefresh();
    } catch {
      // partial failure — refresh to show current state
      fetchData();
    } finally {
      setIsClearing(false);
    }
  }

  if (isLoading) {
    return (
      <div className="dashboard" data-testid="dashboard-loading">
        <h1>Dashboard</h1>
        <p>Loading nutritional data...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="dashboard" data-testid="dashboard-error">
        <h1>Dashboard</h1>
        <p className="dashboard__error-message">{error}</p>
        <button
          className="dashboard__retry-button"
          onClick={fetchData}
          data-testid="dashboard-retry"
        >
          Retry
        </button>
      </div>
    );
  }

  const totalCalories = summary?.totalCalories ?? 0;
  const totalProtein = summary?.totalProtein ?? 0;
  const totalCarbohydrates = summary?.totalCarbohydrates ?? 0;
  const totalFat = summary?.totalFat ?? 0;
  const goalProgress = summary?.goalProgress ?? null;

  return (
    <div className="dashboard" data-testid="dashboard">
      <h1>Dashboard</h1>

      {/* Nutrient cards with color-coded progress */}
      <div className="dashboard__summary" data-testid="dashboard-summary">
        <NutrientCard
          label="Calories"
          value={totalCalories}
          unit="kcal"
          progressPercent={goalProgress?.caloriesPercent}
        />
        <NutrientCard
          label="Protein"
          value={totalProtein}
          unit="g"
          progressPercent={goalProgress?.proteinPercent}
        />
        <NutrientCard
          label="Carbohydrates"
          value={totalCarbohydrates}
          unit="g"
          progressPercent={goalProgress?.carbohydratesPercent}
        />
        <NutrientCard
          label="Fat"
          value={totalFat}
          unit="g"
          progressPercent={goalProgress?.fatPercent}
        />
      </div>

      {/* Today's meals */}
      <div className="daily-meals-card">
        <div className="daily-meals__header">
          <h2>Today's Meals</h2>
          {todayMeals.length > 0 && (
            <button
              className="daily-meals__clear-all"
              onClick={handleClearAll}
              disabled={isClearing}
            >
              {isClearing ? 'Clearing...' : '🗑 Clear All'}
            </button>
          )}
        </div>
        {todayMeals.length === 0 ? (
          <p className="daily-meals__empty">No meals logged today. Go to Log Meal to get started.</p>
        ) : (
          <ul className="daily-meals__list">
            {todayMeals.map((meal) => (
              <li key={meal.id} className="daily-meals__item">
                <span className="daily-meals__time">
                  {new Date(meal.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <div className="daily-meals__foods">
                  {meal.items.map((item, i) => (
                    <div key={i} className="daily-meals__food">
                      <span className="daily-meals__food-name">{item.name}</span>
                      <span className="daily-meals__food-cal">{item.calories} kcal</span>
                      <span className={`badge ${item.dataSource === 'usda_verified' ? 'badge-usda' : 'badge-ai'}`}>
                        {item.dataSource === 'usda_verified' ? '✓ USDA' : '⚡ AI'}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="daily-meals__actions">
                  <span className="daily-meals__total">
                    {meal.items.reduce((sum, item) => sum + item.calories, 0)} kcal
                  </span>
                  <button
                    className="daily-meals__delete"
                    onClick={() => handleDeleteMeal(meal.id)}
                    title="Delete this meal"
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Charts */}
      <CalorieBarChart />
      <MacroBreakdownChart
        totalProtein={totalProtein}
        totalCarbohydrates={totalCarbohydrates}
        totalFat={totalFat}
        totalCalories={totalCalories}
      />
    </div>
  );
}

export default DashboardPage;
