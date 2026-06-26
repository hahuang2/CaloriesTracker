import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DashboardPage } from './DashboardPage';
import { DashboardProvider } from '../contexts/DashboardContext';

// Mock the api client
vi.mock('../api/client', () => ({
  apiClient: {
    getDailySummary: vi.fn(),
  },
}));

import { apiClient } from '../api/client';

const mockGetDailySummary = vi.mocked(apiClient.getDailySummary);

function renderDashboard() {
  return render(
    <DashboardProvider>
      <DashboardPage />
    </DashboardProvider>
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    mockGetDailySummary.mockReturnValue(new Promise(() => {})); // never resolves
    renderDashboard();
    expect(screen.getByTestId('dashboard-loading')).toBeInTheDocument();
    expect(screen.getByText('Loading nutritional data...')).toBeInTheDocument();
  });

  it('displays daily totals after successful fetch', async () => {
    mockGetDailySummary.mockResolvedValue({
      date: '2024-01-15',
      totalCalories: 1500,
      totalProtein: 80,
      totalCarbohydrates: 200,
      totalFat: 50,
      goal: null,
      goalProgress: null,
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    });

    expect(screen.getByTestId('nutrient-calories')).toHaveTextContent('1500');
    expect(screen.getByTestId('nutrient-calories')).toHaveTextContent('kcal');
    expect(screen.getByTestId('nutrient-protein')).toHaveTextContent('80');
    expect(screen.getByTestId('nutrient-protein')).toHaveTextContent('g');
    expect(screen.getByTestId('nutrient-carbohydrates')).toHaveTextContent('200');
    expect(screen.getByTestId('nutrient-carbohydrates')).toHaveTextContent('g');
    expect(screen.getByTestId('nutrient-fat')).toHaveTextContent('50');
    expect(screen.getByTestId('nutrient-fat')).toHaveTextContent('g');
  });

  it('shows zero values when no meals logged', async () => {
    mockGetDailySummary.mockResolvedValue({
      date: '2024-01-15',
      totalCalories: 0,
      totalProtein: 0,
      totalCarbohydrates: 0,
      totalFat: 0,
      goal: null,
      goalProgress: null,
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    });

    expect(screen.getByTestId('nutrient-calories')).toHaveTextContent('0');
    expect(screen.getByTestId('nutrient-protein')).toHaveTextContent('0');
    expect(screen.getByTestId('nutrient-carbohydrates')).toHaveTextContent('0');
    expect(screen.getByTestId('nutrient-fat')).toHaveTextContent('0');
  });

  it('displays error state when API call fails', async () => {
    mockGetDailySummary.mockRejectedValue(new Error('Network error'));

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-error')).toBeInTheDocument();
    });

    expect(screen.getByText('Could not load nutritional data')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-retry')).toBeInTheDocument();
  });

  it('retries fetch when retry button is clicked', async () => {
    mockGetDailySummary.mockRejectedValueOnce(new Error('Network error'));
    mockGetDailySummary.mockResolvedValueOnce({
      date: '2024-01-15',
      totalCalories: 500,
      totalProtein: 30,
      totalCarbohydrates: 60,
      totalFat: 20,
      goal: null,
      goalProgress: null,
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-error')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.click(screen.getByTestId('dashboard-retry'));

    await waitFor(() => {
      expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    });

    expect(screen.getByTestId('nutrient-calories')).toHaveTextContent('500');
    expect(mockGetDailySummary).toHaveBeenCalledTimes(2);
  });

  it('passes correct date and timezone to API', async () => {
    mockGetDailySummary.mockResolvedValue({
      date: '2024-01-15',
      totalCalories: 0,
      totalProtein: 0,
      totalCarbohydrates: 0,
      totalFat: 0,
      goal: null,
      goalProgress: null,
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    });

    expect(mockGetDailySummary).toHaveBeenCalledTimes(1);
    const [date, tz] = mockGetDailySummary.mock.calls[0];
    // date should be in YYYY-MM-DD format
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // timezone should be a valid IANA timezone
    expect(tz).toBeTruthy();
    expect(typeof tz).toBe('string');
  });

  it('auto-refreshes when triggerRefresh is called via context', async () => {
    const { DashboardProvider: Provider, useDashboardRefresh } = await import('../contexts/DashboardContext');

    mockGetDailySummary.mockResolvedValue({
      date: '2024-01-15',
      totalCalories: 100,
      totalProtein: 10,
      totalCarbohydrates: 15,
      totalFat: 5,
      goal: null,
      goalProgress: null,
    });

    // Component that triggers refresh
    function RefreshTrigger() {
      const { triggerRefresh } = useDashboardRefresh();
      return <button data-testid="trigger-refresh" onClick={triggerRefresh}>Refresh</button>;
    }

    render(
      <Provider>
        <DashboardPage />
        <RefreshTrigger />
      </Provider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('dashboard')).toBeInTheDocument();
    });

    expect(mockGetDailySummary).toHaveBeenCalledTimes(1);

    // Update mock to return new values
    mockGetDailySummary.mockResolvedValue({
      date: '2024-01-15',
      totalCalories: 2000,
      totalProtein: 100,
      totalCarbohydrates: 250,
      totalFat: 70,
      goal: null,
      goalProgress: null,
    });

    const user = userEvent.setup();
    await user.click(screen.getByTestId('trigger-refresh'));

    await waitFor(() => {
      expect(screen.getByTestId('nutrient-calories')).toHaveTextContent('2000');
    });

    expect(mockGetDailySummary).toHaveBeenCalledTimes(2);
  });

  describe('Progress Indicators', () => {
    it('displays progress percentages when goalProgress is set', async () => {
      mockGetDailySummary.mockResolvedValue({
        date: '2024-01-15',
        totalCalories: 1500,
        totalProtein: 75,
        totalCarbohydrates: 200,
        totalFat: 50,
        goal: { calories: 2000, protein: 100, carbohydrates: 250, fat: 70 },
        goalProgress: {
          caloriesPercent: 75,
          proteinPercent: 75,
          carbohydratesPercent: 80,
          fatPercent: 71,
        },
      });

      renderDashboard();

      await waitFor(() => {
        expect(screen.getByTestId('dashboard')).toBeInTheDocument();
      });

      expect(screen.getByTestId('progress-calories')).toHaveTextContent('75% of daily goal');
      expect(screen.getByTestId('progress-protein')).toHaveTextContent('75% of daily goal');
      expect(screen.getByTestId('progress-carbohydrates')).toHaveTextContent('80% of daily goal');
      expect(screen.getByTestId('progress-fat')).toHaveTextContent('71% of daily goal');
    });

    it('hides progress indicators when no goal is configured', async () => {
      mockGetDailySummary.mockResolvedValue({
        date: '2024-01-15',
        totalCalories: 1500,
        totalProtein: 75,
        totalCarbohydrates: 200,
        totalFat: 50,
        goal: null,
        goalProgress: null,
      });

      renderDashboard();

      await waitFor(() => {
        expect(screen.getByTestId('dashboard')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('progress-calories')).not.toBeInTheDocument();
      expect(screen.queryByTestId('progress-protein')).not.toBeInTheDocument();
      expect(screen.queryByTestId('progress-carbohydrates')).not.toBeInTheDocument();
      expect(screen.queryByTestId('progress-fat')).not.toBeInTheDocument();
    });

    it('updates progress indicators when goal changes via refresh', async () => {
      const { DashboardProvider: Provider, useDashboardRefresh } = await import('../contexts/DashboardContext');

      mockGetDailySummary.mockResolvedValue({
        date: '2024-01-15',
        totalCalories: 1500,
        totalProtein: 75,
        totalCarbohydrates: 200,
        totalFat: 50,
        goal: null,
        goalProgress: null,
      });

      function RefreshTrigger() {
        const { triggerRefresh } = useDashboardRefresh();
        return <button data-testid="trigger-refresh" onClick={triggerRefresh}>Refresh</button>;
      }

      render(
        <Provider>
          <DashboardPage />
          <RefreshTrigger />
        </Provider>
      );

      await waitFor(() => {
        expect(screen.getByTestId('dashboard')).toBeInTheDocument();
      });

      // Initially no progress indicators
      expect(screen.queryByTestId('progress-calories')).not.toBeInTheDocument();

      // Simulate goal being set - now API returns goalProgress
      mockGetDailySummary.mockResolvedValue({
        date: '2024-01-15',
        totalCalories: 1500,
        totalProtein: 75,
        totalCarbohydrates: 200,
        totalFat: 50,
        goal: { calories: 2000, protein: 100, carbohydrates: 250, fat: 70 },
        goalProgress: {
          caloriesPercent: 75,
          proteinPercent: 75,
          carbohydratesPercent: 80,
          fatPercent: 71,
        },
      });

      const user = userEvent.setup();
      await user.click(screen.getByTestId('trigger-refresh'));

      await waitFor(() => {
        expect(screen.getByTestId('progress-calories')).toHaveTextContent('75% of daily goal');
      });

      expect(screen.getByTestId('progress-protein')).toHaveTextContent('75% of daily goal');
      expect(screen.getByTestId('progress-carbohydrates')).toHaveTextContent('80% of daily goal');
      expect(screen.getByTestId('progress-fat')).toHaveTextContent('71% of daily goal');
    });

    it('displays 0% progress when no food consumed but goal is set', async () => {
      mockGetDailySummary.mockResolvedValue({
        date: '2024-01-15',
        totalCalories: 0,
        totalProtein: 0,
        totalCarbohydrates: 0,
        totalFat: 0,
        goal: { calories: 2000, protein: 100, carbohydrates: 250, fat: 70 },
        goalProgress: {
          caloriesPercent: 0,
          proteinPercent: 0,
          carbohydratesPercent: 0,
          fatPercent: 0,
        },
      });

      renderDashboard();

      await waitFor(() => {
        expect(screen.getByTestId('dashboard')).toBeInTheDocument();
      });

      expect(screen.getByTestId('progress-calories')).toHaveTextContent('0% of daily goal');
      expect(screen.getByTestId('progress-protein')).toHaveTextContent('0% of daily goal');
      expect(screen.getByTestId('progress-carbohydrates')).toHaveTextContent('0% of daily goal');
      expect(screen.getByTestId('progress-fat')).toHaveTextContent('0% of daily goal');
    });
  });
});
