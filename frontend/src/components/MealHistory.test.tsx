import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MealHistory } from './MealHistory';
import { MealEntry } from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual('../api/client');
  return {
    ...actual,
    apiClient: {
      getMealHistory: vi.fn(),
      updateMeal: vi.fn(),
      deleteMeal: vi.fn(),
    },
  };
});

const mockOnRefresh = vi.fn(() => vi.fn());
vi.mock('../contexts/DashboardContext', () => ({
  useDashboardRefresh: () => ({
    triggerRefresh: vi.fn(),
    onRefresh: mockOnRefresh,
  }),
}));

import { apiClient } from '../api/client';

const sampleMeals: MealEntry[] = [
  {
    id: 'meal-1',
    userId: 'user-1',
    items: [
      {
        name: 'Grilled Chicken',
        calories: 250,
        protein: 35.0,
        carbohydrates: 0.5,
        fat: 12.0,
        dataSource: 'usda_verified',
      },
      {
        name: 'Brown Rice',
        calories: 215,
        protein: 5.0,
        carbohydrates: 45.0,
        fat: 1.8,
        dataSource: 'ai_estimated',
      },
    ],
    timestamp: '2024-01-15T12:00:00.000Z',
    createdAt: '2024-01-15T12:00:00.000Z',
  },
  {
    id: 'meal-2',
    userId: 'user-1',
    items: [
      {
        name: 'Banana',
        calories: 105,
        protein: 1.3,
        carbohydrates: 27.0,
        fat: 0.4,
        dataSource: 'usda_verified',
      },
    ],
    timestamp: '2024-01-14T08:00:00.000Z',
    createdAt: '2024-01-14T08:00:00.000Z',
  },
];

describe('MealHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches and displays meal history on mount', async () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue(sampleMeals);

    render(<MealHistory />);

    expect(screen.getByText('Loading meals...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Grilled Chicken/)).toBeInTheDocument();
    });

    expect(screen.getByText(/Banana/)).toBeInTheDocument();
  });

  it('shows meal summary with first item name and total calories', async () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue(sampleMeals);

    render(<MealHistory />);

    await waitFor(() => {
      expect(screen.getByText(/Grilled Chicken \+1 more — 465 kcal/)).toBeInTheDocument();
      expect(screen.getByText(/Banana — 105 kcal/)).toBeInTheDocument();
    });
  });

  it('shows empty state when no meals found', async () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue([]);

    render(<MealHistory />);

    await waitFor(() => {
      expect(screen.getByText('No meals found for the selected date range.')).toBeInTheDocument();
    });
  });

  it('shows error message when fetch fails', async () => {
    vi.mocked(apiClient.getMealHistory).mockRejectedValue({
      error: { message: 'Database unavailable' },
    });

    render(<MealHistory />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Database unavailable');
    });
  });

  it('has date range inputs defaulting to last 7 days', () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue([]);

    render(<MealHistory />);

    const startInput = screen.getByLabelText('Start date') as HTMLInputElement;
    const endInput = screen.getByLabelText('End date') as HTMLInputElement;

    expect(startInput.value).toBeTruthy();
    expect(endInput.value).toBeTruthy();

    // End date should be today
    const today = new Date().toISOString().split('T')[0];
    expect(endInput.value).toBe(today);
  });

  it('refetches meals when date range changes', async () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue(sampleMeals);

    render(<MealHistory />);

    await waitFor(() => {
      expect(apiClient.getMealHistory).toHaveBeenCalledTimes(1);
    });

    const startInput = screen.getByLabelText('Start date');
    fireEvent.change(startInput, { target: { value: '2024-01-01' } });

    await waitFor(() => {
      expect(apiClient.getMealHistory).toHaveBeenCalledTimes(2);
    });
  });

  it('opens MealDetailModal when a meal is clicked', async () => {
    vi.mocked(apiClient.getMealHistory).mockResolvedValue(sampleMeals);

    render(<MealHistory />);

    await waitFor(() => {
      expect(screen.getByText(/Grilled Chicken/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Grilled Chicken/));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Meal details' })).toBeInTheDocument();
    });
  });
});
