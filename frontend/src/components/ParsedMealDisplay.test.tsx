import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ParsedMealDisplay } from './ParsedMealDisplay';
import { ParsedMeal } from '../api/client';

// Mock the apiClient module
vi.mock('../api/client', async () => {
  const actual = await vi.importActual('../api/client');
  return {
    ...actual,
    apiClient: {
      saveMeal: vi.fn(),
    },
  };
});

// Mock the DashboardContext
const mockTriggerRefresh = vi.fn();
vi.mock('../contexts/DashboardContext', () => ({
  useDashboardRefresh: () => ({
    triggerRefresh: mockTriggerRefresh,
    onRefresh: vi.fn(() => vi.fn()),
  }),
}));

import { apiClient } from '../api/client';

describe('ParsedMealDisplay', () => {
  const mockOnDismiss = vi.fn();

  const sampleParsedMeal: ParsedMeal = {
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
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays food items with name, calories, protein, carbs, fat', () => {
    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    expect(screen.getByText('Grilled Chicken')).toBeInTheDocument();
    expect(screen.getByText('250')).toBeInTheDocument();
    expect(screen.getByText('35')).toBeInTheDocument();
    expect(screen.getByText('0.5')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();

    expect(screen.getByText('Brown Rice')).toBeInTheDocument();
    expect(screen.getByText('215')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('45')).toBeInTheDocument();
    expect(screen.getByText('1.8')).toBeInTheDocument();
  });

  it('displays "USDA Verified" badge for usda_verified items', () => {
    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    expect(screen.getByText('✓ USDA Verified')).toBeInTheDocument();
    expect(screen.getByLabelText('USDA Verified')).toBeInTheDocument();
  });

  it('displays "AI Estimated" badge for ai_estimated items', () => {
    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    expect(screen.getByText('⚡ AI Estimated')).toBeInTheDocument();
    expect(screen.getByLabelText('AI Estimated')).toBeInTheDocument();
  });

  it('shows "Confirm & Save" and "Dismiss" buttons', () => {
    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    expect(screen.getByRole('button', { name: 'Confirm & Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('calls onDismiss when Dismiss button is clicked', () => {
    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(mockOnDismiss).toHaveBeenCalledTimes(1);
  });

  it('saves meal and triggers refresh on Confirm & Save', async () => {
    const saveMock = vi.mocked(apiClient.saveMeal);
    saveMock.mockResolvedValue({
      id: '123',
      userId: 'user1',
      items: sampleParsedMeal.items,
      timestamp: '2024-01-01T12:00:00.000Z',
      createdAt: '2024-01-01T12:00:00.000Z',
    });

    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Save' }));

    await waitFor(() => {
      expect(saveMock).toHaveBeenCalledWith({
        items: sampleParsedMeal.items,
        timestamp: expect.any(String),
      });
    });

    await waitFor(() => {
      expect(mockTriggerRefresh).toHaveBeenCalledTimes(1);
      expect(mockOnDismiss).toHaveBeenCalledTimes(1);
    });
  });

  it('shows saving state while saving', async () => {
    const saveMock = vi.mocked(apiClient.saveMeal);
    saveMock.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({
        id: '123',
        userId: 'user1',
        items: sampleParsedMeal.items,
        timestamp: '2024-01-01T12:00:00.000Z',
        createdAt: '2024-01-01T12:00:00.000Z',
      }), 100))
    );

    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Save' }));

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();

    await waitFor(() => {
      expect(mockOnDismiss).toHaveBeenCalled();
    });
  });

  it('shows error message when save fails', async () => {
    const saveMock = vi.mocked(apiClient.saveMeal);
    saveMock.mockRejectedValue({
      error: { message: 'Server error' },
    });

    render(<ParsedMealDisplay parsedMeal={sampleParsedMeal} onDismiss={mockOnDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Save' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Server error');
    });

    // onDismiss should NOT have been called
    expect(mockOnDismiss).not.toHaveBeenCalled();
  });

  it('shows rephrasing message when no food items are found', () => {
    const emptyMeal: ParsedMeal = { items: [] };

    render(<ParsedMealDisplay parsedMeal={emptyMeal} onDismiss={mockOnDismiss} />);

    expect(
      screen.getByText("Couldn't identify any food items. Try rephrasing your description.")
    ).toBeInTheDocument();

    // Should still show dismiss button
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('calls onDismiss from the no-food-items view', () => {
    const emptyMeal: ParsedMeal = { items: [] };

    render(<ParsedMealDisplay parsedMeal={emptyMeal} onDismiss={mockOnDismiss} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(mockOnDismiss).toHaveBeenCalledTimes(1);
  });
});
