import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GoalsPage } from './GoalsPage';
import { DashboardProvider } from '../contexts/DashboardContext';

vi.mock('../api/client', () => ({
  apiClient: {
    getGoal: vi.fn(),
    setGoal: vi.fn(),
  },
}));

import { apiClient } from '../api/client';

const mockGetGoal = vi.mocked(apiClient.getGoal);
const mockSetGoal = vi.mocked(apiClient.setGoal);

function renderGoals() {
  return render(
    <DashboardProvider>
      <GoalsPage />
    </DashboardProvider>
  );
}

describe('GoalsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    mockGetGoal.mockReturnValue(new Promise(() => {}));
    renderGoals();
    expect(screen.getByTestId('goals-loading')).toBeInTheDocument();
  });

  it('displays "no goal set" message when user has no configured goal', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    expect(screen.getByTestId('no-goal-message')).toBeInTheDocument();
    expect(screen.getByText('No daily goal configured. Set your targets below.')).toBeInTheDocument();
  });

  it('pre-populates form when goal exists', async () => {
    mockGetGoal.mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbohydrates: 250,
      fat: 65,
    });

    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    expect(screen.getByTestId('input-calories')).toHaveValue(2000);
    expect(screen.getByTestId('input-protein')).toHaveValue(150);
    expect(screen.getByTestId('input-carbohydrates')).toHaveValue(250);
    expect(screen.getByTestId('input-fat')).toHaveValue(65);
    // Should not show "no goal" message when goal exists
    expect(screen.queryByTestId('no-goal-message')).not.toBeInTheDocument();
  });

  it('shows validation error for calories out of range', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    const caloriesInput = screen.getByTestId('input-calories');
    await user.type(caloriesInput, '10001');
    // Fill other fields with valid values
    await user.type(screen.getByTestId('input-protein'), '100');
    await user.type(screen.getByTestId('input-carbohydrates'), '200');
    await user.type(screen.getByTestId('input-fat'), '50');
    await user.click(screen.getByTestId('goals-submit'));

    expect(screen.getByTestId('error-calories')).toHaveTextContent('Calories must be between 1 and 10000');
  });

  it('shows validation error for non-numeric values', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    // Type non-numeric into protein by setting value directly
    const proteinInput = screen.getByTestId('input-protein');
    await user.type(proteinInput, 'abc');
    await user.type(screen.getByTestId('input-calories'), '2000');
    await user.type(screen.getByTestId('input-carbohydrates'), '200');
    await user.type(screen.getByTestId('input-fat'), '50');
    await user.click(screen.getByTestId('goals-submit'));

    // number inputs won't accept 'abc', resulting in empty value
    expect(screen.getByTestId('error-protein')).toBeInTheDocument();
  });

  it('shows validation error for empty required fields', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.click(screen.getByTestId('goals-submit'));

    expect(screen.getByTestId('error-calories')).toHaveTextContent('Calories is required');
    expect(screen.getByTestId('error-protein')).toHaveTextContent('Protein is required');
    expect(screen.getByTestId('error-carbohydrates')).toHaveTextContent('Carbohydrates is required');
    expect(screen.getByTestId('error-fat')).toHaveTextContent('Fat is required');
  });

  it('submits form successfully and shows success message', async () => {
    mockGetGoal.mockResolvedValue(null);
    mockSetGoal.mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbohydrates: 250,
      fat: 65,
    });

    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByTestId('input-calories'), '2000');
    await user.type(screen.getByTestId('input-protein'), '150');
    await user.type(screen.getByTestId('input-carbohydrates'), '250');
    await user.type(screen.getByTestId('input-fat'), '65');
    await user.click(screen.getByTestId('goals-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('goals-success')).toBeInTheDocument();
    });

    expect(screen.getByText('Daily goal saved successfully')).toBeInTheDocument();
    expect(mockSetGoal).toHaveBeenCalledWith({
      calories: 2000,
      protein: 150,
      carbohydrates: 250,
      fat: 65,
    });
  });

  it('retains form values on save failure and shows error', async () => {
    mockGetGoal.mockResolvedValue(null);
    mockSetGoal.mockRejectedValue(new Error('Server error'));

    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByTestId('input-calories'), '2000');
    await user.type(screen.getByTestId('input-protein'), '150');
    await user.type(screen.getByTestId('input-carbohydrates'), '250');
    await user.type(screen.getByTestId('input-fat'), '65');
    await user.click(screen.getByTestId('goals-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('goals-error')).toBeInTheDocument();
    });

    expect(screen.getByText('Failed to save goal. Please try again.')).toBeInTheDocument();
    // Form values should be retained
    expect(screen.getByTestId('input-calories')).toHaveValue(2000);
    expect(screen.getByTestId('input-protein')).toHaveValue(150);
    expect(screen.getByTestId('input-carbohydrates')).toHaveValue(250);
    expect(screen.getByTestId('input-fat')).toHaveValue(65);
  });

  it('shows submitting state while saving', async () => {
    mockGetGoal.mockResolvedValue(null);
    mockSetGoal.mockReturnValue(new Promise(() => {})); // never resolves

    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByTestId('input-calories'), '2000');
    await user.type(screen.getByTestId('input-protein'), '150');
    await user.type(screen.getByTestId('input-carbohydrates'), '250');
    await user.type(screen.getByTestId('input-fat'), '65');
    await user.click(screen.getByTestId('goals-submit'));

    expect(screen.getByTestId('goals-submit')).toBeDisabled();
    expect(screen.getByTestId('goals-submit')).toHaveTextContent('Saving...');
  });

  it('shows validation error for negative protein', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByTestId('input-calories'), '2000');
    // Type negative value
    const proteinInput = screen.getByTestId('input-protein');
    await user.type(proteinInput, '-5');
    await user.type(screen.getByTestId('input-carbohydrates'), '200');
    await user.type(screen.getByTestId('input-fat'), '50');
    await user.click(screen.getByTestId('goals-submit'));

    expect(screen.getByTestId('error-protein')).toHaveTextContent('Protein must be between 0 and 1000');
  });

  it('shows validation error for calories of 0', async () => {
    mockGetGoal.mockResolvedValue(null);
    renderGoals();

    await waitFor(() => {
      expect(screen.getByTestId('goals-page')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.type(screen.getByTestId('input-calories'), '0');
    await user.type(screen.getByTestId('input-protein'), '100');
    await user.type(screen.getByTestId('input-carbohydrates'), '200');
    await user.type(screen.getByTestId('input-fat'), '50');
    await user.click(screen.getByTestId('goals-submit'));

    expect(screen.getByTestId('error-calories')).toHaveTextContent('Calories must be between 1 and 10000');
  });
});
