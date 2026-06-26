import { useState, useEffect, useCallback } from 'react';
import { apiClient, type DailyGoal } from '../api/client';
import { useDashboardRefresh } from '../contexts/DashboardContext';

interface FormValues {
  calories: string;
  protein: string;
  carbohydrates: string;
  fat: string;
}

interface FormErrors {
  calories?: string;
  protein?: string;
  carbohydrates?: string;
  fat?: string;
}

const INITIAL_VALUES: FormValues = {
  calories: '',
  protein: '',
  carbohydrates: '',
  fat: '',
};

function validate(values: FormValues): FormErrors {
  const errors: FormErrors = {};

  // Calories: required, integer, 1-10000
  const caloriesStr = values.calories.trim();
  if (caloriesStr === '') {
    errors.calories = 'Calories is required';
  } else {
    const calories = Number(caloriesStr);
    if (isNaN(calories) || !Number.isFinite(calories)) {
      errors.calories = 'Calories must be a valid number';
    } else if (!Number.isInteger(calories)) {
      errors.calories = 'Calories must be a whole number';
    } else if (calories < 1 || calories > 10000) {
      errors.calories = 'Calories must be between 1 and 10000';
    }
  }

  // Protein: optional, number, 0-1000
  const proteinStr = values.protein.trim();
  if (proteinStr !== '') {
    const protein = Number(proteinStr);
    if (isNaN(protein) || !Number.isFinite(protein)) {
      errors.protein = 'Protein must be a valid number';
    } else if (protein < 0 || protein > 1000) {
      errors.protein = 'Protein must be between 0 and 1000';
    }
  }

  // Carbohydrates: optional, number, 0-2000
  const carbsStr = values.carbohydrates.trim();
  if (carbsStr !== '') {
    const carbs = Number(carbsStr);
    if (isNaN(carbs) || !Number.isFinite(carbs)) {
      errors.carbohydrates = 'Carbohydrates must be a valid number';
    } else if (carbs < 0 || carbs > 2000) {
      errors.carbohydrates = 'Carbohydrates must be between 0 and 2000';
    }
  }

  // Fat: optional, number, 0-1000
  const fatStr = values.fat.trim();
  if (fatStr !== '') {
    const fat = Number(fatStr);
    if (isNaN(fat) || !Number.isFinite(fat)) {
      errors.fat = 'Fat must be a valid number';
    } else if (fat < 0 || fat > 1000) {
      errors.fat = 'Fat must be between 0 and 1000';
    }
  }

  return errors;
}

export function GoalsPage() {
  const [formValues, setFormValues] = useState<FormValues>(INITIAL_VALUES);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasGoal, setHasGoal] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const { triggerRefresh } = useDashboardRefresh();

  const fetchGoal = useCallback(async () => {
    setIsLoading(true);
    try {
      const goal = await apiClient.getGoal();
      if (goal) {
        setHasGoal(true);
        setFormValues({
          calories: String(goal.calories),
          protein: String(goal.protein),
          carbohydrates: String(goal.carbohydrates),
          fat: String(goal.fat),
        });
      } else {
        setHasGoal(false);
      }
    } catch {
      // If fetch fails, just show empty form
      setHasGoal(false);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGoal();
  }, [fetchGoal]);

  function handleChange(field: keyof FormValues, value: string) {
    setFormValues((prev) => ({ ...prev, [field]: value }));
    // Clear field-level error when user edits
    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
    // Clear success/error messages on edit
    setSuccessMessage(null);
    setSubmitError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSuccessMessage(null);
    setSubmitError(null);

    const errors = validate(formValues);
    setFormErrors(errors);

    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      const goal: DailyGoal = {
        calories: Number(formValues.calories),
        protein: formValues.protein.trim() ? Number(formValues.protein) : 0,
        carbohydrates: formValues.carbohydrates.trim() ? Number(formValues.carbohydrates) : 0,
        fat: formValues.fat.trim() ? Number(formValues.fat) : 0,
      };
      await apiClient.setGoal(goal);
      setHasGoal(true);
      setSuccessMessage('Daily goal saved successfully');
      triggerRefresh();
    } catch {
      setSubmitError('Failed to save goal. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <div className="goals-page" data-testid="goals-loading">
        <h1>Daily Goals</h1>
        <p>Loading goal...</p>
      </div>
    );
  }

  return (
    <div className="goals-page" data-testid="goals-page">
      <h1>Daily Goals</h1>

      {!hasGoal && (
        <p className="goals-page__no-goal" data-testid="no-goal-message">
          No daily goal configured. Set your targets below.
        </p>
      )}

      {successMessage && (
        <div className="goals-page__success" data-testid="goals-success" role="alert">
          {successMessage}
        </div>
      )}

      {submitError && (
        <div className="goals-page__error" data-testid="goals-error" role="alert">
          {submitError}
        </div>
      )}

      <form onSubmit={handleSubmit} data-testid="goal-form" noValidate>
        <div className="form-field">
          <label htmlFor="calories">Calories (kcal)</label>
          <input
            id="calories"
            type="number"
            data-testid="input-calories"
            value={formValues.calories}
            onChange={(e) => handleChange('calories', e.target.value)}
            min={1}
            max={10000}
            step={1}
            disabled={isSubmitting}
            aria-invalid={!!formErrors.calories}
            aria-describedby={formErrors.calories ? 'error-calories' : undefined}
          />
          {formErrors.calories && (
            <span className="form-field__error" id="error-calories" data-testid="error-calories" role="alert">
              {formErrors.calories}
            </span>
          )}
        </div>

        <div className="form-field">
          <label htmlFor="protein">Protein (g)</label>
          <input
            id="protein"
            type="number"
            data-testid="input-protein"
            value={formValues.protein}
            onChange={(e) => handleChange('protein', e.target.value)}
            min={0}
            max={1000}
            disabled={isSubmitting}
            aria-invalid={!!formErrors.protein}
            aria-describedby={formErrors.protein ? 'error-protein' : undefined}
          />
          {formErrors.protein && (
            <span className="form-field__error" id="error-protein" data-testid="error-protein" role="alert">
              {formErrors.protein}
            </span>
          )}
        </div>

        <div className="form-field">
          <label htmlFor="carbohydrates">Carbohydrates (g)</label>
          <input
            id="carbohydrates"
            type="number"
            data-testid="input-carbohydrates"
            value={formValues.carbohydrates}
            onChange={(e) => handleChange('carbohydrates', e.target.value)}
            min={0}
            max={2000}
            disabled={isSubmitting}
            aria-invalid={!!formErrors.carbohydrates}
            aria-describedby={formErrors.carbohydrates ? 'error-carbohydrates' : undefined}
          />
          {formErrors.carbohydrates && (
            <span className="form-field__error" id="error-carbohydrates" data-testid="error-carbohydrates" role="alert">
              {formErrors.carbohydrates}
            </span>
          )}
        </div>

        <div className="form-field">
          <label htmlFor="fat">Fat (g)</label>
          <input
            id="fat"
            type="number"
            data-testid="input-fat"
            value={formValues.fat}
            onChange={(e) => handleChange('fat', e.target.value)}
            min={0}
            max={1000}
            disabled={isSubmitting}
            aria-invalid={!!formErrors.fat}
            aria-describedby={formErrors.fat ? 'error-fat' : undefined}
          />
          {formErrors.fat && (
            <span className="form-field__error" id="error-fat" data-testid="error-fat" role="alert">
              {formErrors.fat}
            </span>
          )}
        </div>

        <button
          type="submit"
          data-testid="goals-submit"
          disabled={isSubmitting}
        >
          {isSubmitting ? 'Saving...' : 'Save Goal'}
        </button>
      </form>
    </div>
  );
}

export default GoalsPage;
