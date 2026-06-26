import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MealsPage } from './MealsPage';

// Mock the apiClient module
vi.mock('../api/client', () => ({
  apiClient: {
    parseMeal: vi.fn(),
    getMealHistory: vi.fn().mockResolvedValue([]),
  },
}));

// Mock the DashboardContext
vi.mock('../contexts/DashboardContext', () => ({
  useDashboardRefresh: () => ({
    triggerRefresh: vi.fn(),
    onRefresh: vi.fn(() => vi.fn()),
  }),
}));

import { apiClient } from '../api/client';

describe('MealsPage - Error Banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows error banner when API returns a timeout error', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'timeout' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken sandwich' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    expect(screen.getByText('The service is taking longer than expected. Please try again.')).toBeInTheDocument();
    expect(screen.getByText('You can try again in a moment.')).toBeInTheDocument();
  });

  it('shows error banner when API returns a rate_limit error', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'rate_limit' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'pasta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    expect(screen.getByText("We're experiencing high demand. Please wait a moment and try again.")).toBeInTheDocument();
    expect(screen.getByText('You can try again in a moment.')).toBeInTheDocument();
  });

  it('shows error banner when API returns service_unavailable error', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'service_unavailable' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'burger' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    expect(screen.getByText('The meal analysis service is temporarily unavailable. Please try again later.')).toBeInTheDocument();
    expect(screen.getByText('You can try again in a moment.')).toBeInTheDocument();
  });

  it('shows error banner for no_food_items without retry guidance', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'no_food_items' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'asdfgh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    expect(screen.getByText("Couldn't identify any food items. Try describing your meal differently.")).toBeInTheDocument();
    expect(screen.queryByText('You can try again in a moment.')).not.toBeInTheDocument();
  });

  it('shows default error banner for unknown errors', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue(new Error('Something unexpected'));

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'food' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('dismisses error banner when dismiss button is clicked', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'timeout' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears error banner when a successful parse occurs', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    // First call fails
    parseMock.mockRejectedValueOnce({ error: { type: 'timeout' } });
    // Second call succeeds
    parseMock.mockResolvedValueOnce({
      items: [{ name: 'Chicken', calories: 200, protein: 25.0, carbohydrates: 0, fat: 8.0, dataSource: 'ai_estimated' as const }],
    });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'chicken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Now succeed
    fireEvent.change(textarea, { target: { value: 'chicken breast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('preserves user input in textarea on error', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({ error: { type: 'service_unavailable' } });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'my big lunch with steak and potatoes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Input should still have the original description
    expect(textarea).toHaveValue('my big lunch with steak and potatoes');
  });

  it('never exposes technical details from API errors', async () => {
    const parseMock = vi.mocked(apiClient.parseMeal);
    parseMock.mockRejectedValue({
      error: {
        type: 'unrecognized_error',
        message: 'Error at POST https://api.openai.com/v1/chat/completions with key sk-abc123: ECONNREFUSED',
      },
    });

    render(<MealsPage />);

    const textarea = screen.getByLabelText('Describe your meal');
    fireEvent.change(textarea, { target: { value: 'pizza' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log Meal' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    const alertContent = screen.getByRole('alert').textContent || '';
    expect(alertContent).not.toContain('sk-abc123');
    expect(alertContent).not.toContain('api.openai.com');
    expect(alertContent).not.toContain('https://');
    expect(alertContent).not.toContain('ECONNREFUSED');
    expect(alertContent).toContain('Something went wrong. Please try again.');
  });
});
