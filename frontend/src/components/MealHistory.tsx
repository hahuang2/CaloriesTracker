import { useState, useEffect, useCallback } from 'react';
import { apiClient, MealEntry } from '../api/client';
import { useDashboardRefresh } from '../contexts/DashboardContext';
import { MealDetailModal } from './MealDetailModal';

export function MealHistory() {
  const [meals, setMeals] = useState<MealEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedMeal, setSelectedMeal] = useState<MealEntry | null>(null);
  const [startDate, setStartDate] = useState(() => getDefaultStartDate());
  const [endDate, setEndDate] = useState(() => getDefaultEndDate());
  const { onRefresh } = useDashboardRefresh();

  const fetchMeals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getMealHistory(startDate, endDate);
      setMeals(data);
    } catch (err: unknown) {
      const message = extractErrorMessage(err, 'Failed to load meal history');
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    fetchMeals();
  }, [fetchMeals]);

  useEffect(() => {
    const unsubscribe = onRefresh(() => {
      fetchMeals();
    });
    return unsubscribe;
  }, [onRefresh, fetchMeals]);

  function handleMealUpdated() {
    fetchMeals();
    setSelectedMeal(null);
  }

  return (
    <div aria-label="Meal history">
      <h2>Meal History</h2>

      <div className="date-range-selector" role="group" aria-label="Date range selector">
        <label>
          Start:
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Start date"
          />
        </label>
        <label>
          End:
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="End date"
          />
        </label>
      </div>

      {loading && <p>Loading meals...</p>}

      {error && (
        <div role="alert" className="error-message">
          {error}
        </div>
      )}

      {!loading && !error && meals.length === 0 && (
        <p>No meals found for the selected date range.</p>
      )}

      {!loading && meals.length > 0 && (
        <ul className="meal-list" aria-label="Meal entries">
          {meals.map((meal) => (
            <li key={meal.id}>
              <button
                type="button"
                onClick={() => setSelectedMeal(meal)}
                className="meal-list-item"
                aria-label={`View meal from ${new Date(meal.timestamp).toLocaleString()}`}
              >
                <span className="meal-date">
                  {new Date(meal.timestamp).toLocaleString()}
                </span>
                <span className="meal-summary">
                  {getMealSummary(meal)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selectedMeal && (
        <MealDetailModal
          meal={selectedMeal}
          onClose={() => setSelectedMeal(null)}
          onUpdated={handleMealUpdated}
        />
      )}
    </div>
  );
}

function getMealSummary(meal: MealEntry): string {
  const totalCalories = meal.items.reduce((sum, item) => sum + item.calories, 0);
  const firstName = meal.items[0]?.name || 'Unknown';
  const extraCount = meal.items.length - 1;
  if (extraCount > 0) {
    return `${firstName} +${extraCount} more — ${totalCalories} kcal`;
  }
  return `${firstName} — ${totalCalories} kcal`;
}

function getDefaultStartDate(): string {
  const date = new Date();
  date.setDate(date.getDate() - 7);
  return date.toISOString().split('T')[0];
}

function getDefaultEndDate(): string {
  return new Date().toISOString().split('T')[0];
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'error' in err) {
    const errObj = err as { error: { message?: string } };
    return errObj.error?.message || fallback;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export default MealHistory;
