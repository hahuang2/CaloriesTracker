import { useState } from 'react';
import { ChatInterface, MealError } from '../components/ChatInterface';
import { ParsedMealDisplay } from '../components/ParsedMealDisplay';
import { MealHistory } from '../components/MealHistory';
import { ParsedMeal } from '../api/client';

export function MealsPage() {
  const [parsedMeal, setParsedMeal] = useState<ParsedMeal | null>(null);
  const [error, setError] = useState<MealError | null>(null);

  function handleParsed(result: ParsedMeal) {
    setParsedMeal(result);
    setError(null);
  }

  function handleError(mealError: MealError) {
    setError(mealError);
  }

  function handleDismissError() {
    setError(null);
  }

  function handleDismissParsed() {
    setParsedMeal(null);
  }

  return (
    <div>
      <h1>Log Meal</h1>
      {error && (
        <ErrorBanner error={error} onDismiss={handleDismissError} />
      )}
      <ChatInterface onParsed={handleParsed} onError={handleError} />
      {parsedMeal && (
        <ParsedMealDisplay parsedMeal={parsedMeal} onDismiss={handleDismissParsed} />
      )}
      <MealHistory />
    </div>
  );
}

interface ErrorBannerProps {
  error: MealError;
  onDismiss: () => void;
}

function ErrorBanner({ error, onDismiss }: ErrorBannerProps) {
  return (
    <div role="alert" aria-label="Error message" className="error-banner">
      <p>{error.message}</p>
      {error.isTransient && (
        <p className="retry-guidance">You can try again in a moment.</p>
      )}
      <button onClick={onDismiss} aria-label="Dismiss error">
        Dismiss
      </button>
    </div>
  );
}

export default MealsPage;
