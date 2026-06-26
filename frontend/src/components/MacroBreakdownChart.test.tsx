import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { MacroBreakdownChart, calculateMacroPercentages } from './MacroBreakdownChart';

describe('calculateMacroPercentages', () => {
  it('returns zeros when all macros are zero', () => {
    const result = calculateMacroPercentages(0, 0, 0);
    expect(result).toEqual({ protein: 0, carbs: 0, fat: 0 });
  });

  it('calculates correct percentages for balanced macros', () => {
    // protein: 50g * 4 = 200cal, carbs: 50g * 4 = 200cal, fat: 22.2g * 9 = ~200cal
    // total_macro_cal = 200 + 200 + 200 = 600
    // protein% = 200/600 * 100 = 33%, carbs% = 200/600 * 100 = 33%, fat% = 100-33-33 = 34%
    const result = calculateMacroPercentages(50, 50, 22.2);
    expect(result.protein + result.carbs + result.fat).toBe(100);
  });

  it('calculates percentages for protein-only diet', () => {
    const result = calculateMacroPercentages(100, 0, 0);
    expect(result).toEqual({ protein: 100, carbs: 0, fat: 0 });
  });

  it('calculates percentages for carbs-only diet', () => {
    const result = calculateMacroPercentages(0, 100, 0);
    expect(result).toEqual({ protein: 0, carbs: 100, fat: 0 });
  });

  it('calculates percentages for fat-only diet', () => {
    const result = calculateMacroPercentages(0, 0, 50);
    expect(result).toEqual({ protein: 0, carbs: 0, fat: 100 });
  });

  it('ensures percentages always sum to 100', () => {
    // Tricky values that might cause rounding issues
    const result = calculateMacroPercentages(33, 33, 15);
    expect(result.protein + result.carbs + result.fat).toBe(100);
  });

  it('handles realistic meal values', () => {
    // protein: 30g * 4 = 120cal, carbs: 60g * 4 = 240cal, fat: 20g * 9 = 180cal
    // total = 540, protein% = 22, carbs% = 44, fat% = 34
    const result = calculateMacroPercentages(30, 60, 20);
    expect(result.protein).toBe(22);
    expect(result.carbs).toBe(44);
    expect(result.fat).toBe(34);
    expect(result.protein + result.carbs + result.fat).toBe(100);
  });
});

describe('MacroBreakdownChart', () => {
  it('shows empty state when all macros are zero', () => {
    render(
      <MacroBreakdownChart
        totalProtein={0}
        totalCarbohydrates={0}
        totalFat={0}
        totalCalories={0}
      />
    );

    expect(screen.getByText('No macro data available')).toBeInTheDocument();
    expect(screen.getByTestId('macro-breakdown-empty')).toBeInTheDocument();
  });

  it('renders donut chart with percentage labels when macros are present', () => {
    render(
      <MacroBreakdownChart
        totalProtein={30}
        totalCarbohydrates={60}
        totalFat={20}
        totalCalories={540}
      />
    );

    expect(screen.getByTestId('macro-breakdown')).toBeInTheDocument();
    expect(screen.getByText('Protein 22%')).toBeInTheDocument();
    expect(screen.getByText('Carbs 44%')).toBeInTheDocument();
    expect(screen.getByText('Fat 34%')).toBeInTheDocument();
  });

  it('renders the donut chart element', () => {
    render(
      <MacroBreakdownChart
        totalProtein={50}
        totalCarbohydrates={50}
        totalFat={20}
        totalCalories={580}
      />
    );

    expect(screen.getByLabelText('Macronutrient breakdown donut chart')).toBeInTheDocument();
  });

  it('renders legend items with correct test ids', () => {
    render(
      <MacroBreakdownChart
        totalProtein={25}
        totalCarbohydrates={40}
        totalFat={15}
        totalCalories={395}
      />
    );

    expect(screen.getByTestId('macro-protein')).toBeInTheDocument();
    expect(screen.getByTestId('macro-carbs')).toBeInTheDocument();
    expect(screen.getByTestId('macro-fat')).toBeInTheDocument();
  });

  it('handles the case where only one macro is non-zero', () => {
    render(
      <MacroBreakdownChart
        totalProtein={50}
        totalCarbohydrates={0}
        totalFat={0}
        totalCalories={200}
      />
    );

    expect(screen.getByText('Protein 100%')).toBeInTheDocument();
    expect(screen.getByText('Carbs 0%')).toBeInTheDocument();
    expect(screen.getByText('Fat 0%')).toBeInTheDocument();
  });
});
