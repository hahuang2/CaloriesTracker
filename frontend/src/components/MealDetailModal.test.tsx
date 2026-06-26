import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MealDetailModal } from './MealDetailModal';
import { MealEntry } from '../api/client';

vi.mock('../api/client', async () => {
  const actual = await vi.importActual('../api/client');
  return {
    ...actual,
    apiClient: {
      updateMeal: vi.fn(),
      deleteMeal: vi.fn(),
    },
  };
});

const mockTriggerRefresh = vi.fn();
vi.mock('../contexts/DashboardContext', () => ({
  useDashboardRefresh: () => ({
    triggerRefresh: mockTriggerRefresh,
    onRefresh: vi.fn(() => vi.fn()),
  }),
}));

import { apiClient } from '../api/client';

const sampleMeal: MealEntry = {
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
};

describe('MealDetailModal', () => {
  const mockOnClose = vi.fn();
  const mockOnUpdated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays meal details with all food items', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    expect(screen.getByText('Grilled Chicken')).toBeInTheDocument();
    expect(screen.getByText('250')).toBeInTheDocument();
    expect(screen.getByText('35')).toBeInTheDocument();

    expect(screen.getByText('Brown Rice')).toBeInTheDocument();
    expect(screen.getByText('215')).toBeInTheDocument();
  });

  it('displays data source badges for each food item', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    expect(screen.getByText('✓ USDA Verified')).toBeInTheDocument();
    expect(screen.getByText('⚡ AI Estimated')).toBeInTheDocument();
  });

  it('shows Edit and Delete buttons', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('closes modal when close button is clicked', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));

    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('switches to edit mode with inline inputs when Edit is clicked', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(screen.getByLabelText('Food name 1')).toHaveValue('Grilled Chicken');
    expect(screen.getByLabelText('Calories 1')).toHaveValue(250);
    expect(screen.getByLabelText('Protein 1')).toHaveValue(35);
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('saves edited meal and triggers refresh', async () => {
    const updateMock = vi.mocked(apiClient.updateMeal);
    updateMock.mockResolvedValue({
      ...sampleMeal,
      items: [
        { ...sampleMeal.items[0], name: 'Baked Chicken' },
        sampleMeal.items[1],
      ],
    });

    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const nameInput = screen.getByLabelText('Food name 1');
    fireEvent.change(nameInput, { target: { value: 'Baked Chicken' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledWith('meal-1', {
        items: expect.arrayContaining([
          expect.objectContaining({ name: 'Baked Chicken' }),
        ]),
      });
    });

    await waitFor(() => {
      expect(mockTriggerRefresh).toHaveBeenCalledTimes(1);
      expect(mockOnUpdated).toHaveBeenCalledTimes(1);
    });
  });

  it('shows error when save fails', async () => {
    vi.mocked(apiClient.updateMeal).mockRejectedValue({
      error: { message: 'Database error during update' },
    });

    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Database error during update');
    });

    expect(mockOnUpdated).not.toHaveBeenCalled();
  });

  it('shows delete confirmation prompt before deleting', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(screen.getByText('Are you sure you want to delete this meal?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('deletes meal on confirmation and triggers refresh', async () => {
    const deleteMock = vi.mocked(apiClient.deleteMeal);
    deleteMock.mockResolvedValue(undefined);

    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith('meal-1');
    });

    await waitFor(() => {
      expect(mockTriggerRefresh).toHaveBeenCalledTimes(1);
      expect(mockOnUpdated).toHaveBeenCalledTimes(1);
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });
  });

  it('shows error when delete fails', async () => {
    vi.mocked(apiClient.deleteMeal).mockRejectedValue({
      error: { message: 'Failed to delete meal from database' },
    });

    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to delete meal from database');
    });

    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it('cancels edit and reverts to original values', () => {
    render(
      <MealDetailModal meal={sampleMeal} onClose={mockOnClose} onUpdated={mockOnUpdated} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    const nameInput = screen.getByLabelText('Food name 1');
    fireEvent.change(nameInput, { target: { value: 'Changed Name' } });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Should show original name again (not in edit mode)
    expect(screen.getByText('Grilled Chicken')).toBeInTheDocument();
    expect(screen.queryByLabelText('Food name 1')).not.toBeInTheDocument();
  });
});
