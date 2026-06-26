import { useState, FormEvent } from 'react';
import { apiClient, ParsedMeal } from '../api/client';

const MAX_LENGTH = 500;

export interface MealError {
  type: string;
  message: string;
  isTransient: boolean;
}

interface ChatInterfaceProps {
  onParsed: (result: ParsedMeal) => void;
  onError: (error: MealError) => void;
}

export function ChatInterface({ onParsed, onError }: ChatInterfaceProps) {
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const charCount = description.length;
  const isOverLimit = charCount > MAX_LENGTH;
  const isEmpty = charCount === 0;
  const isSubmitDisabled = isEmpty || isOverLimit || loading;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    // Client-side validation
    if (isEmpty) {
      setValidationError('Meal description cannot be empty. Please enter between 1 and 500 characters.');
      return;
    }
    if (isOverLimit) {
      setValidationError(`Meal description cannot exceed ${MAX_LENGTH} characters. Please shorten your description.`);
      return;
    }

    setValidationError(null);
    setLoading(true);

    try {
      const result = await apiClient.parseMeal(description);
      onParsed(result);
      setDescription('');
    } catch (err: unknown) {
      // Preserve input on error
      const mealError = classifyError(err);
      onError(mealError);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Meal description form">
      <div>
        <label htmlFor="meal-description">Describe your meal</label>
        <textarea
          id="meal-description"
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            if (validationError) {
              setValidationError(null);
            }
          }}
          placeholder="e.g., I had a grilled chicken sandwich with a side salad and a glass of orange juice"
          rows={4}
          disabled={loading}
          aria-describedby="char-counter validation-error"
        />
        <div id="char-counter" aria-live="polite">
          <span className={isOverLimit ? 'error' : ''}>
            {charCount}/{MAX_LENGTH}
          </span>
        </div>
      </div>

      {validationError && (
        <div id="validation-error" role="alert" className="error">
          {validationError}
        </div>
      )}

      <button type="submit" disabled={isSubmitDisabled}>
        {loading ? 'Parsing...' : 'Log Meal'}
      </button>

      {loading && (
        <div aria-live="polite" role="status">
          Analyzing your meal description...
        </div>
      )}
    </form>
  );
}

function classifyError(err: unknown): MealError {
  const errorType = extractErrorType(err);

  switch (errorType) {
    case 'timeout':
      return {
        type: 'timeout',
        message: 'The service is taking longer than expected. Please try again.',
        isTransient: true,
      };
    case 'rate_limit':
      return {
        type: 'rate_limit',
        message: "We're experiencing high demand. Please wait a moment and try again.",
        isTransient: true,
      };
    case 'service_unavailable':
      return {
        type: 'service_unavailable',
        message: 'The meal analysis service is temporarily unavailable. Please try again later.',
        isTransient: true,
      };
    case 'no_food_items':
      return {
        type: 'no_food_items',
        message: "Couldn't identify any food items. Try describing your meal differently.",
        isTransient: false,
      };
    default:
      return {
        type: 'unknown',
        message: 'Something went wrong. Please try again.',
        isTransient: false,
      };
  }
}

function extractErrorType(err: unknown): string {
  if (err && typeof err === 'object' && 'error' in err) {
    const errorObj = (err as { error: { type?: string; code?: string } }).error;
    if (errorObj && typeof errorObj.type === 'string') {
      return errorObj.type;
    }
    if (errorObj && typeof errorObj.code === 'string') {
      const code = errorObj.code.toLowerCase();
      if (code === 'ai_timeout') return 'timeout';
      if (code === 'rate_limited') return 'rate_limit';
      if (code === 'ai_service_error') return 'service_unavailable';
      return code;
    }
  }
  return 'unknown';
}

export default ChatInterface;
