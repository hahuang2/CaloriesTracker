import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ChatInterface, MealError } from './ChatInterface';

// Mock the apiClient module
vi.mock('../api/client', () => ({
  apiClient: {
    parseMeal: vi.fn(),
  },
}));

import { apiClient } from '../api/client';

describe('ChatInterface', () => {
  const mockOnParsed = vi.fn();
  const mockOnError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders textarea, character counter, and submit button', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    expect(screen.getByLabelText('Describe your meal')).toBeInTheDocument();
    expect(screen.getByText('0/500')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log Meal' })).toBeInTheDocument();
  });

  it('updates character counter as user types', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken sandwich' } });

    expect(screen.getByText('16/500')).toBeInTheDocument();
  });

  it('disables submit button when textarea is empty', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const button = screen.getByRole('button', { name: 'Log Meal' });
    expect(button).toBeDisabled();
  });

  it('disables submit button when text exceeds 500 characters', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'a'.repeat(501) } });

    const button = screen.getByRole('button', { name: 'Log Meal' });
    expect(button).toBeDisabled();
  });

  it('shows validation error when submitting empty description', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    // Force submit via form (button is disabled, but we test the handler)
    const form = screen.getByRole('form');
    fireEvent.submit(form);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Meal description cannot be empty'
    );
  });

  it('shows validation error when submitting description over 500 chars', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'a'.repeat(501) } });

    const form = screen.getByRole('form');
    fireEvent.submit(form);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'cannot exceed 500 characters'
    );
  });

  it('clears validation error when user types after error', () => {
    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    // Trigger validation error
    const form = screen.getByRole('form');
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // Type something
    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'hello' } });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows loading state during parsing', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ items: [] }), 100))
    );

    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken sandwich' } });

    const button = screen.getByRole('button', { name: 'Log Meal' });
    fireEvent.click(button);

    expect(screen.getByRole('button', { name: 'Parsing...' })).toBeDisabled();
    expect(screen.getByText('Analyzing your meal description...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Log Meal' })).toBeInTheDocument();
    });
  });

  it('calls onParsed with result on successful submit', async () => {
    const mockResult = {
      items: [
        { name: 'Chicken Sandwich', calories: 450, protein: 30.0, carbohydrates: 40.0, fat: 15.0, dataSource: 'usda_verified' as const },
      ],
    };
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockResolvedValue(mockResult);

    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken sandwich' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(mockOnParsed).toHaveBeenCalledWith(mockResult);
    });

    // Input should be cleared on success
    expect(textarea).toHaveValue('');
  });

  it('calls onError with MealError on failed submit and preserves input', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({
      error: { type: 'timeout' },
    });

    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken sandwich' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(mockOnError).toHaveBeenCalledWith({
        type: 'timeout',
        message: 'The service is taking longer than expected. Please try again.',
        isTransient: true,
      });
    });

    // Input should be preserved on error
    expect(textarea).toHaveValue('chicken sandwich');
  });

  it('handles unknown error format gracefully', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue(new Error('Network error'));

    render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'a meal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(mockOnError).toHaveBeenCalledWith({
        type: 'unknown',
        message: 'Something went wrong. Please try again.',
        isTransient: false,
      });
    });
  });

  describe('error classification', () => {
    it('classifies timeout errors', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { type: 'timeout' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'salad' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('timeout');
        expect(errorArg.isTransient).toBe(true);
        expect(errorArg.message).toBe('The service is taking longer than expected. Please try again.');
      });
    });

    it('classifies rate_limit errors', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { type: 'rate_limit' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'pasta' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('rate_limit');
        expect(errorArg.isTransient).toBe(true);
        expect(errorArg.message).toBe("We're experiencing high demand. Please wait a moment and try again.");
      });
    });

    it('classifies service_unavailable errors', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { type: 'service_unavailable' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'burger' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('service_unavailable');
        expect(errorArg.isTransient).toBe(true);
        expect(errorArg.message).toBe('The meal analysis service is temporarily unavailable. Please try again later.');
      });
    });

    it('classifies no_food_items errors', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { type: 'no_food_items' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'asdfghjkl' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('no_food_items');
        expect(errorArg.isTransient).toBe(false);
        expect(errorArg.message).toBe("Couldn't identify any food items. Try describing your meal differently.");
      });
    });

    it('classifies AI_TIMEOUT code to timeout', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { code: 'AI_TIMEOUT' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'pizza' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('timeout');
        expect(errorArg.isTransient).toBe(true);
      });
    });

    it('classifies RATE_LIMITED code to rate_limit', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { code: 'RATE_LIMITED' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'sushi' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('rate_limit');
        expect(errorArg.isTransient).toBe(true);
      });
    });

    it('classifies AI_SERVICE_ERROR code to service_unavailable', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({ error: { code: 'AI_SERVICE_ERROR' } });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'tacos' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.type).toBe('service_unavailable');
        expect(errorArg.isTransient).toBe(true);
      });
    });

    it('never exposes API keys in error messages', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({
        error: {
          type: 'unknown_type',
          message: 'Error with key sk-proj-abc123: API call to https://api.openai.com/v1/chat failed',
        },
      });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'food' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.message).not.toContain('sk-proj');
        expect(errorArg.message).not.toContain('api.openai.com');
        expect(errorArg.message).not.toContain('https://');
        expect(errorArg.message).toBe('Something went wrong. Please try again.');
      });
    });

    it('never exposes stack traces in error messages', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      const errorWithStack = new Error('Connection refused');
      errorWithStack.stack = 'Error: Connection refused\n    at Object.<anonymous> (/app/src/services/parser.ts:42:11)';
      parseMock.mockRejectedValue(errorWithStack);

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'rice' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.message).not.toContain('at Object');
        expect(errorArg.message).not.toContain('.ts:');
        expect(errorArg.message).not.toContain('parser.ts');
        expect(errorArg.message).toBe('Something went wrong. Please try again.');
      });
    });

    it('never exposes internal URLs in error messages', async () => {
      const parseMock = vi.mocked(apiClient.parseMeal);
      parseMock.mockRejectedValue({
        error: {
          type: 'something',
          message: 'Failed to connect to http://meal-parser:8000/parse',
        },
      });

      render(<ChatInterface onParsed={mockOnParsed} onError={mockOnError} />);

      const textarea = screen.getByLabelText('Describe your meal');
      fireEvent.change(textarea, { target: { value: 'eggs' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

      await waitFor(() => {
        const errorArg: MealError = mockOnError.mock.calls[0][0];
        expect(errorArg.message).not.toContain('http://');
        expect(errorArg.message).not.toContain('meal-parser');
        expect(errorArg.message).not.toContain(':8000');
        expect(errorArg.message).toBe('Something went wrong. Please try again.');
      });
    });
  });
});
