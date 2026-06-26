import { Router, Request, Response, NextFunction } from 'express';
import { supabase } from '../supabaseClient';
import { AppError } from '../middleware/errorHandler';

const router = Router();

/**
 * GET /search?name=<food_name>
 * Look up a custom food by name for the authenticated user.
 * Returns the custom food if found, or null.
 */
router.get('/search', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;
    const name = req.query.name as string;

    if (!name || !name.trim()) {
      res.json({ food: null });
      return;
    }

    const { data, error } = await supabase
      .from('custom_foods')
      .select('*')
      .eq('user_id', userId)
      .ilike('name', name.trim())
      .limit(1)
      .single();

    if (error || !data) {
      res.json({ food: null });
      return;
    }

    res.json({
      food: {
        name: data.name,
        calories: data.calories,
        protein: data.protein,
        carbohydrates: data.carbohydrates,
        fat: data.fat,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /
 * Save a custom food for the authenticated user.
 * Upserts — if the food name already exists for this user, updates the values.
 */
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;
    const { name, calories, protein, carbohydrates, fat } = req.body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      const error: AppError = new Error('Food name is required');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'name';
      throw error;
    }

    if (typeof calories !== 'number' || calories < 0) {
      const error: AppError = new Error('Calories must be a non-negative number');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'calories';
      throw error;
    }

    const { data, error } = await supabase
      .from('custom_foods')
      .upsert(
        {
          user_id: userId,
          name: name.trim(),
          calories: Math.round(calories),
          protein: protein || 0,
          carbohydrates: carbohydrates || 0,
          fat: fat || 0,
        },
        { onConflict: 'user_id,name' }
      )
      .select()
      .single();

    if (error) {
      const dbError: AppError = new Error('Failed to save custom food');
      dbError.statusCode = 503;
      dbError.code = 'DATABASE_ERROR';
      throw dbError;
    }

    res.status(201).json({ food: data });
  } catch (err) {
    next(err);
  }
});

export default router;
