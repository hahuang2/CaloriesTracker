import { Router, Request, Response, NextFunction } from 'express';
import { supabase } from '../supabaseClient';
import { AppError } from '../middleware/errorHandler';

const router = Router();

/**
 * Validates daily goal fields against allowed ranges.
 * Returns the field name if invalid, or null if all valid.
 */
function validateGoalFields(body: any): { field: string; message: string } | null {
  const { calories, protein, carbohydrates, fat } = body;

  // Calories: required, integer, 1-10000
  if (calories === undefined || calories === null) {
    return { field: 'calories', message: 'Calories is required' };
  }
  if (typeof calories !== 'number' || !Number.isFinite(calories)) {
    return { field: 'calories', message: 'Calories must be a number' };
  }
  if (!Number.isInteger(calories)) {
    return { field: 'calories', message: 'Calories must be an integer' };
  }
  if (calories < 1 || calories > 10000) {
    return { field: 'calories', message: 'Calories must be between 1 and 10000' };
  }

  // Protein: optional, numeric, 0-1000
  if (protein !== undefined && protein !== null) {
    if (typeof protein !== 'number' || !Number.isFinite(protein)) {
      return { field: 'protein', message: 'Protein must be a number' };
    }
    if (protein < 0 || protein > 1000) {
      return { field: 'protein', message: 'Protein must be between 0 and 1000' };
    }
  }

  // Carbohydrates: optional, numeric, 0-2000
  if (carbohydrates !== undefined && carbohydrates !== null) {
    if (typeof carbohydrates !== 'number' || !Number.isFinite(carbohydrates)) {
      return { field: 'carbohydrates', message: 'Carbohydrates must be a number' };
    }
    if (carbohydrates < 0 || carbohydrates > 2000) {
      return { field: 'carbohydrates', message: 'Carbohydrates must be between 0 and 2000' };
    }
  }

  // Fat: optional, numeric, 0-1000
  if (fat !== undefined && fat !== null) {
    if (typeof fat !== 'number' || !Number.isFinite(fat)) {
      return { field: 'fat', message: 'Fat must be a number' };
    }
    if (fat < 0 || fat > 1000) {
      return { field: 'fat', message: 'Fat must be between 0 and 1000' };
    }
  }

  return null;
}

/**
 * GET /
 * Retrieve the user's current daily goal.
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;

    const { data, error } = await supabase
      .from('daily_goals')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (error) {
      // PGRST116 means no rows found — return null goal
      if (error.code === 'PGRST116') {
        res.json({ goal: null });
        return;
      }
      const dbError: AppError = new Error('Failed to retrieve daily goal');
      dbError.statusCode = 503;
      dbError.code = 'DATABASE_ERROR';
      throw dbError;
    }

    res.json({ goal: data });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /
 * Set or update the user's daily goal (upsert on user_id).
 */
router.put('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;

    // Validate input
    const validationError = validateGoalFields(req.body);
    if (validationError) {
      const error: AppError = new Error(validationError.message);
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = validationError.field;
      throw error;
    }

    const { calories, protein, carbohydrates, fat } = req.body;

    const { data, error } = await supabase
      .from('daily_goals')
      .upsert(
        {
          user_id: userId,
          calories,
          protein: protein ?? 0,
          carbohydrates: carbohydrates ?? 0,
          fat: fat ?? 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )
      .select()
      .single();

    if (error) {
      const dbError: AppError = new Error('Failed to save daily goal');
      dbError.statusCode = 503;
      dbError.code = 'DATABASE_ERROR';
      throw dbError;
    }

    res.json({ goal: data });
  } catch (err) {
    next(err);
  }
});

export default router;
