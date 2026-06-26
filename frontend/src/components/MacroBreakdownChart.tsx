export interface MacroBreakdownChartProps {
  totalProtein: number;
  totalCarbohydrates: number;
  totalFat: number;
  totalCalories: number;
}

export interface MacroPercentages {
  protein: number;
  carbs: number;
  fat: number;
}

/**
 * Calculate macronutrient caloric percentages.
 * Uses total macro calories (protein×4 + carbs×4 + fat×9) as the denominator
 * so percentages always sum to 100%.
 */
export function calculateMacroPercentages(
  proteinG: number,
  carbsG: number,
  fatG: number
): MacroPercentages {
  const proteinCal = proteinG * 4;
  const carbsCal = carbsG * 4;
  const fatCal = fatG * 9;
  const totalMacroCal = proteinCal + carbsCal + fatCal;

  if (totalMacroCal === 0) {
    return { protein: 0, carbs: 0, fat: 0 };
  }

  const proteinPct = Math.round((proteinCal / totalMacroCal) * 100);
  const carbsPct = Math.round((carbsCal / totalMacroCal) * 100);
  const fatPct = 100 - proteinPct - carbsPct; // Ensure sum is exactly 100

  return { protein: proteinPct, carbs: carbsPct, fat: fatPct };
}

export function MacroBreakdownChart({
  totalProtein,
  totalCarbohydrates,
  totalFat,
}: MacroBreakdownChartProps) {
  const allZero = totalProtein === 0 && totalCarbohydrates === 0 && totalFat === 0;

  if (allZero) {
    return (
      <div className="macro-breakdown" data-testid="macro-breakdown-empty">
        <h2 className="macro-breakdown__title">Macro Breakdown</h2>
        <p className="macro-breakdown__empty">No macro data available</p>
      </div>
    );
  }

  const { protein, carbs, fat } = calculateMacroPercentages(
    totalProtein,
    totalCarbohydrates,
    totalFat
  );

  // Calculate cumulative stops for conic-gradient
  const proteinStop = protein;
  const carbsStop = proteinStop + carbs;

  const donutStyle: React.CSSProperties = {
    width: '200px',
    height: '200px',
    borderRadius: '50%',
    background: `conic-gradient(
      #4caf50 0% ${proteinStop}%,
      #2196f3 ${proteinStop}% ${carbsStop}%,
      #ff9800 ${carbsStop}% 100%
    )`,
    position: 'relative',
    margin: '0 auto',
  };

  const donutHoleStyle: React.CSSProperties = {
    width: '120px',
    height: '120px',
    borderRadius: '50%',
    background: '#fff',
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
  };

  return (
    <div className="macro-breakdown" data-testid="macro-breakdown">
      <h2 className="macro-breakdown__title">Macro Breakdown</h2>
      <div className="macro-breakdown__chart" style={donutStyle} aria-label="Macronutrient breakdown donut chart">
        <div style={donutHoleStyle} />
      </div>
      <div className="macro-breakdown__legend" data-testid="macro-breakdown-legend">
        <div className="macro-breakdown__legend-item" data-testid="macro-protein">
          <span className="macro-breakdown__legend-color" style={{ backgroundColor: '#4caf50' }} />
          <span className="macro-breakdown__legend-label">Protein {protein}%</span>
        </div>
        <div className="macro-breakdown__legend-item" data-testid="macro-carbs">
          <span className="macro-breakdown__legend-color" style={{ backgroundColor: '#2196f3' }} />
          <span className="macro-breakdown__legend-label">Carbs {carbs}%</span>
        </div>
        <div className="macro-breakdown__legend-item" data-testid="macro-fat">
          <span className="macro-breakdown__legend-color" style={{ backgroundColor: '#ff9800' }} />
          <span className="macro-breakdown__legend-label">Fat {fat}%</span>
        </div>
      </div>
    </div>
  );
}

export default MacroBreakdownChart;
