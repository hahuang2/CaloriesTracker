import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CalorieBarChart } from './CalorieBarChart';

vi.mock('../api/client', () => ({
  apiClient: {
    getCalorieHistory: vi.fn(),
  },
}));

import { apiClient } from '../api/client';

const mockGetCalorieHistory = vi.mocked(apiClient.getCalorieHistory);

describe('CalorieBarChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    mockGetCalorieHistory.mockReturnValue(new Promise(() => {}));
    render(<CalorieBarChart />);
    expect(screen.getByTestId('chart-loading')).toBeInTheDocument();
    expect(screen.getByText('Loading chart data...')).toBeInTheDocument();
  });

  it('fetches 7 days of history by default', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
      { date: '2024-01-14', totalCalories: 2200 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    expect(mockGetCalorieHistory).toHaveBeenCalledWith(7, expect.any(String));
  });

  it('renders bars with date labels formatted as MM/DD', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
      { date: '2024-01-14', totalCalories: 2200 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    expect(screen.getByText('01/15')).toBeInTheDocument();
    expect(screen.getByText('01/14')).toBeInTheDocument();
  });

  it('renders calorie values on each bar', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
      { date: '2024-01-14', totalCalories: 2200 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    expect(screen.getByText('1800')).toBeInTheDocument();
    expect(screen.getByText('2200')).toBeInTheDocument();
  });

  it('shows zero-value bars for days with no meals', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
      { date: '2024-01-14', totalCalories: 0 },
      { date: '2024-01-13', totalCalories: 500 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    // The zero-value bar should still render
    const zeroBar = screen.getByTestId('bar-2024-01-14');
    expect(zeroBar).toBeInTheDocument();
    expect(zeroBar).toHaveTextContent('0');
  });

  it('shows empty state when all days have 0 calories', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 0 },
      { date: '2024-01-14', totalCalories: 0 },
      { date: '2024-01-13', totalCalories: 0 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-empty')).toBeInTheDocument();
    });

    expect(screen.getByText('No meals logged in this period')).toBeInTheDocument();
  });

  it('shows error state when fetch fails', async () => {
    mockGetCalorieHistory.mockRejectedValue(new Error('Network error'));

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-error')).toBeInTheDocument();
    });

    expect(screen.getByText('Could not load calorie history')).toBeInTheDocument();
  });

  it('refetches with 14 days when 14d button is clicked', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
      { date: '2024-01-14', totalCalories: 2200 },
    ]);

    const user = userEvent.setup();
    await user.click(screen.getByTestId('range-btn-14'));

    await waitFor(() => {
      expect(mockGetCalorieHistory).toHaveBeenCalledWith(14, expect.any(String));
    });
  });

  it('refetches with 30 days when 30d button is clicked', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    const user = userEvent.setup();
    await user.click(screen.getByTestId('range-btn-30'));

    await waitFor(() => {
      expect(mockGetCalorieHistory).toHaveBeenCalledWith(30, expect.any(String));
    });
  });

  it('marks the active range button with aria-pressed', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 1800 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    expect(screen.getByTestId('range-btn-7')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('range-btn-14')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('range-btn-30')).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders bars proportional to max calories', async () => {
    mockGetCalorieHistory.mockResolvedValue([
      { date: '2024-01-15', totalCalories: 2000 },
      { date: '2024-01-14', totalCalories: 1000 },
    ]);

    render(<CalorieBarChart />);

    await waitFor(() => {
      expect(screen.getByTestId('chart-bars')).toBeInTheDocument();
    });

    // The tallest bar (2000) should be 100%, the other (1000) should be 50%
    const bars = screen.getAllByRole('img');
    expect(bars[0]).toHaveStyle({ height: '100%' });
    expect(bars[1]).toHaveStyle({ height: '50%' });
  });
});
