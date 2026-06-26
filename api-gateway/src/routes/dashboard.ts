import { Router, Request, Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler';
import { supabase } from '../supabaseClient';

const router = Router();

/**
 * Validates an IANA timezone string.
 * Uses Intl.DateTimeFormat to check if the timezone is valid.
 */
function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Calculates the start and end of a day in the given timezone, returned as UTC ISO strings.
 */
function getDayBoundsInUTC(dateStr: string, tz: string): { start: string; end: string } {
  // Parse the date string as a date in the given timezone
  // dateStr is YYYY-MM-DD
  const [year, month, day] = dateStr.split('-').map(Number);

  // Create a date at midnight in the given timezone by using toLocaleString trick
  // We'll construct the date using the timezone offset
  const startLocal = new Date(
    new Date(`${dateStr}T00:00:00`).toLocaleString('en-US', { timeZone: tz })
  );

  // A more reliable approach: create the date using temporal-like logic
  // Get the UTC offset for midnight of that day in the target timezone
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  // Find UTC time that corresponds to midnight in the target timezone
  // We do this by creating a date and adjusting
  const targetMidnight = new Date(`${dateStr}T00:00:00`);
  // Get what time it shows in the target timezone
  const parts = formatter.formatToParts(targetMidnight);
  const getPart = (type: string) => parts.find(p => p.type === type)?.value || '0';

  const displayedHour = parseInt(getPart('hour'));
  const displayedMinute = parseInt(getPart('minute'));
  const displayedDay = parseInt(getPart('day'));
  const displayedMonth = parseInt(getPart('month'));

  // Calculate the offset: targetMidnight in UTC shows as some time in the tz
  // We need to find what UTC time shows as 00:00 in the tz
  // If targetMidnight (assumed UTC) displays as e.g. 19:00 prev day in tz,
  // then midnight in tz = targetMidnight + (24 - 19) hours... this gets complex

  // Simpler approach: use the timezone offset directly
  const utcStart = getUTCForLocalMidnight(dateStr, tz);
  const utcEnd = new Date(utcStart.getTime() + 24 * 60 * 60 * 1000);

  return {
    start: utcStart.toISOString(),
    end: utcEnd.toISOString(),
  };
}

/**
 * Gets the UTC Date object that corresponds to midnight (00:00:00) of the given date
 * in the specified timezone.
 */
function getUTCForLocalMidnight(dateStr: string, tz: string): Date {
  // Create a date object for the given date at noon UTC (to avoid DST edge cases in calculation)
  const refDate = new Date(`${dateStr}T12:00:00Z`);

  // Get the offset between UTC and the target timezone at this reference point
  // by comparing the UTC time with what it displays in the target timezone
  const utcFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const tzFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  // Format a known UTC time in the target timezone to find the offset
  const utcStr = utcFormatter.format(refDate); // e.g., "2024-01-15, 12:00:00"
  const tzStr = tzFormatter.format(refDate);   // e.g., "2024-01-15, 07:00:00" for America/New_York

  // Parse both to get the offset in minutes
  const utcTime = parseFormattedDate(utcStr);
  const tzTime = parseFormattedDate(tzStr);

  // Offset = tz - utc (in ms)
  const offsetMs = tzTime.getTime() - utcTime.getTime();

  // Midnight in tz = dateStr T00:00:00 in tz
  // In UTC this would be: midnight - offset
  const midnightLocal = new Date(`${dateStr}T00:00:00Z`);
  const midnightUTC = new Date(midnightLocal.getTime() - offsetMs);

  return midnightUTC;
}

/**
 * Parses a date string formatted as "YYYY-MM-DD, HH:MM:SS" into a Date object (treated as UTC).
 */
function parseFormattedDate(str: string): Date {
  // Format: "2024-01-15, 12:00:00"
  const cleaned = str.replace(',', '').trim();
  const [datePart, timePart] = cleaned.split(' ');
  return new Date(`${datePart}T${timePart}Z`);
}

/**
 * Validates a date string in YYYY-MM-DD format.
 */
function isValidDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const date = new Date(`${dateStr}T00:00:00Z`);
  return !isNaN(date.getTime());
}

/**
 * GET /summary?date=YYYY-MM-DD&tz=IANA_TIMEZONE
 *
 * Returns daily nutritional totals for the specified date in the given timezone.
 * Includes goal and goal progress if a daily goal is configured.
 */
router.get('/summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { date, tz } = req.query;
    const userId = req.user!.id;

    // Validate date parameter
    if (!date || typeof date !== 'string' || !isValidDate(date)) {
      const error: AppError = new Error('Date parameter is required in YYYY-MM-DD format');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'date';
      throw error;
    }

    // Validate timezone parameter
    if (!tz || typeof tz !== 'string' || !isValidTimezone(tz)) {
      const error: AppError = new Error('Timezone parameter is required and must be a valid IANA timezone');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'tz';
      throw error;
    }

    // Calculate day bounds in UTC
    const { start, end } = getDayBoundsInUTC(date, tz);

    // Query food items joined through meal_entries for this user and day
    const { data: foodItems, error: queryError } = await supabase
      .from('food_items')
      .select('calories, protein, carbohydrates, fat, meal_entry_id, meal_entries!inner(user_id, logged_at)')
      .gte('meal_entries.logged_at', start)
      .lt('meal_entries.logged_at', end)
      .eq('meal_entries.user_id', userId);

    if (queryError) {
      const error: AppError = new Error('Failed to retrieve daily summary');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Sum nutritional values
    let totalCalories = 0;
    let totalProtein = 0;
    let totalCarbohydrates = 0;
    let totalFat = 0;

    if (foodItems) {
      for (const item of foodItems) {
        totalCalories += item.calories || 0;
        totalProtein += item.protein || 0;
        totalCarbohydrates += item.carbohydrates || 0;
        totalFat += item.fat || 0;
      }
    }

    // Round values
    totalProtein = Math.round(totalProtein * 10) / 10;
    totalCarbohydrates = Math.round(totalCarbohydrates * 10) / 10;
    totalFat = Math.round(totalFat * 10) / 10;

    // Fetch user's daily goal
    const { data: goalData, error: goalError } = await supabase
      .from('daily_goals')
      .select('calories, protein, carbohydrates, fat')
      .eq('user_id', userId)
      .single();

    let goal: { calories: number; protein: number; carbohydrates: number; fat: number } | null = null;
    let goalProgress: { caloriesPercent: number; proteinPercent: number; carbohydratesPercent: number; fatPercent: number } | null = null;

    if (!goalError && goalData) {
      goal = {
        calories: goalData.calories,
        protein: goalData.protein,
        carbohydrates: goalData.carbohydrates,
        fat: goalData.fat,
      };

      // Calculate progress percentages: (consumed / goal) × 100, rounded to nearest whole number
      goalProgress = {
        caloriesPercent: goal.calories > 0 ? Math.round((totalCalories / goal.calories) * 100) : 0,
        proteinPercent: goal.protein > 0 ? Math.round((totalProtein / goal.protein) * 100) : 0,
        carbohydratesPercent: goal.carbohydrates > 0 ? Math.round((totalCarbohydrates / goal.carbohydrates) * 100) : 0,
        fatPercent: goal.fat > 0 ? Math.round((totalFat / goal.fat) * 100) : 0,
      };
    }

    res.json({
      date,
      totalCalories,
      totalProtein,
      totalCarbohydrates,
      totalFat,
      goal,
      goalProgress,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /history?days=N&tz=IANA_TIMEZONE
 *
 * Returns daily calorie totals for the past N days (7, 14, or 30).
 */
router.get('/history', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { days, tz } = req.query;
    const userId = req.user!.id;

    // Validate days parameter
    const daysNum = Number(days);
    if (!days || ![7, 14, 30].includes(daysNum)) {
      const error: AppError = new Error('Days parameter must be 7, 14, or 30');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'days';
      throw error;
    }

    // Validate timezone parameter
    if (!tz || typeof tz !== 'string' || !isValidTimezone(tz)) {
      const error: AppError = new Error('Timezone parameter is required and must be a valid IANA timezone');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'tz';
      throw error;
    }

    // Calculate the date range: today and past N-1 days
    const today = new Date();
    const todayStr = today.toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD in target tz

    // Build array of dates
    const dates: string[] = [];
    for (let i = daysNum - 1; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
      const dateStr = d.toLocaleDateString('en-CA', { timeZone: tz });
      if (!dates.includes(dateStr)) {
        dates.push(dateStr);
      }
    }

    // Get the overall UTC range for the query (oldest day start to newest day end)
    const oldestDate = dates[0];
    const newestDate = dates[dates.length - 1];
    const { start: rangeStart } = getDayBoundsInUTC(oldestDate, tz);
    const { end: rangeEnd } = getDayBoundsInUTC(newestDate, tz);

    // Query all food items in the range
    const { data: foodItems, error: queryError } = await supabase
      .from('food_items')
      .select('calories, meal_entries!inner(user_id, logged_at)')
      .gte('meal_entries.logged_at', rangeStart)
      .lt('meal_entries.logged_at', rangeEnd)
      .eq('meal_entries.user_id', userId);

    if (queryError) {
      const error: AppError = new Error('Failed to retrieve calorie history');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Group calories by date in the target timezone
    const caloriesByDate: Record<string, number> = {};
    for (const dateStr of dates) {
      caloriesByDate[dateStr] = 0;
    }

    if (foodItems) {
      for (const item of foodItems) {
        const mealEntry = item.meal_entries as any;
        const loggedAt = new Date(mealEntry.logged_at);
        const itemDate = loggedAt.toLocaleDateString('en-CA', { timeZone: tz });
        if (caloriesByDate[itemDate] !== undefined) {
          caloriesByDate[itemDate] += item.calories || 0;
        }
      }
    }

    // Build response array
    const history = dates.map(dateStr => ({
      date: dateStr,
      totalCalories: caloriesByDate[dateStr] || 0,
    }));

    res.json(history);
  } catch (err) {
    next(err);
  }
});

export default router;
