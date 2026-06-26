import { Router, Request, Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler';
import { supabase } from '../supabaseClient';

const router = Router();

const MEAL_PARSER_URL = process.env.MEAL_PARSER_URL || 'http://localhost:5000';
const CIRCUIT_BREAKER_THRESHOLD = 5; // consecutive failures to open circuit
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 1000; // 30 seconds cooldown
const REQUEST_TIMEOUT_MS = 30 * 1000; // 30 seconds timeout (multiple USDA lookups can take time)

// Circuit breaker state
interface CircuitBreakerState {
  failureCount: number;
  lastFailureTime: number | null;
  isOpen: boolean;
}

export const circuitBreaker: CircuitBreakerState = {
  failureCount: 0,
  lastFailureTime: null,
  isOpen: false,
};

/**
 * Check if the circuit breaker should allow the request through.
 * Returns true if the request should be blocked (circuit is open).
 */
function isCircuitOpen(): boolean {
  if (!circuitBreaker.isOpen) {
    return false;
  }

  // Check if cooldown period has elapsed
  if (
    circuitBreaker.lastFailureTime &&
    Date.now() - circuitBreaker.lastFailureTime >= CIRCUIT_BREAKER_COOLDOWN_MS
  ) {
    // Reset circuit breaker (half-open → allow request through)
    circuitBreaker.isOpen = false;
    circuitBreaker.failureCount = 0;
    circuitBreaker.lastFailureTime = null;
    return false;
  }

  return true;
}

/**
 * Record a failure in the circuit breaker.
 */
function recordFailure(): void {
  circuitBreaker.failureCount++;
  circuitBreaker.lastFailureTime = Date.now();

  if (circuitBreaker.failureCount >= CIRCUIT_BREAKER_THRESHOLD) {
    circuitBreaker.isOpen = true;
  }
}

/**
 * Record a success, resetting the circuit breaker.
 */
function recordSuccess(): void {
  circuitBreaker.failureCount = 0;
  circuitBreaker.lastFailureTime = null;
  circuitBreaker.isOpen = false;
}

/**
 * POST /parse
 * Validates the meal description and forwards to the Python Meal Parser service.
 */
router.post('/parse', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { description } = req.body;

    // Validate description presence and type
    if (!description || typeof description !== 'string') {
      const error: AppError = new Error('Description is required and must be a string');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'description';
      throw error;
    }

    // Validate description length (1-500 characters)
    if (description.length < 1 || description.length > 500) {
      const error: AppError = new Error(
        'Description must be between 1 and 500 characters'
      );
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'description';
      throw error;
    }

    // Check circuit breaker
    if (isCircuitOpen()) {
      const error: AppError = new Error('Meal Parser service is temporarily unavailable');
      error.statusCode = 502;
      error.code = 'AI_SERVICE_ERROR';
      throw error;
    }

    // Forward request to Meal Parser with timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${MEAL_PARSER_URL}/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const data = await response.json();

      if (!response.ok) {
        // Meal Parser returned an error response — forward it as-is
        recordFailure();
        res.status(response.status).json(data);
        return;
      }

      // Success — reset circuit breaker
      recordSuccess();

      // Check if user has custom foods that override any parsed items
      if (data.items && Array.isArray(data.items) && data.items.length > 0 && req.user) {
        for (let i = 0; i < data.items.length; i++) {
          const item = data.items[i];
          const { data: customFood } = await supabase
            .from('custom_foods')
            .select('name, calories, protein, carbohydrates, fat')
            .eq('user_id', req.user.id)
            .ilike('name', item.name)
            .limit(1)
            .single();

          if (customFood) {
            data.items[i] = {
              ...item,
              calories: customFood.calories,
              protein: customFood.protein,
              carbohydrates: customFood.carbohydrates,
              fat: customFood.fat,
              dataSource: 'user_custom',
            };
          }
        }
      }

      res.json(data);
    } catch (fetchError: any) {
      clearTimeout(timeoutId);
      recordFailure();

      if (fetchError.name === 'AbortError') {
        const error: AppError = new Error('Meal Parser request timed out');
        error.statusCode = 504;
        error.code = 'AI_TIMEOUT';
        throw error;
      }

      // Network error or other fetch failure
      const error: AppError = new Error('Meal Parser service unavailable');
      error.statusCode = 502;
      error.code = 'AI_SERVICE_ERROR';
      throw error;
    }
  } catch (err) {
    next(err);
  }
});

// --- Validation helpers ---

interface FoodItemInput {
  name: string;
  calories: number;
  protein: number;
  carbohydrates: number;
  fat: number;
  dataSource: string;
}

const VALID_DATA_SOURCES = ['usda_verified', 'ai_estimated', 'user_custom'];

function validateFoodItems(items: unknown): { valid: boolean; error?: AppError } {
  if (!Array.isArray(items)) {
    const err: AppError = new Error('Items must be an array');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    err.field = 'items';
    return { valid: false, error: err };
  }

  if (items.length < 1 || items.length > 50) {
    const err: AppError = new Error('Items must contain between 1 and 50 food items');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    err.field = 'items';
    return { valid: false, error: err };
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i] as FoodItemInput;

    if (!item.name || typeof item.name !== 'string') {
      const err: AppError = new Error(`Item at index ${i} must have a valid name`);
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      err.field = 'items';
      return { valid: false, error: err };
    }

    // Validate nutritional bounds (non-negative, ≤ 99999)
    const nutritionalFields: Array<{ key: keyof FoodItemInput; label: string }> = [
      { key: 'calories', label: 'calories' },
      { key: 'protein', label: 'protein' },
      { key: 'carbohydrates', label: 'carbohydrates' },
      { key: 'fat', label: 'fat' },
    ];

    for (const field of nutritionalFields) {
      const value = item[field.key];
      if (typeof value !== 'number' || isNaN(value as number)) {
        const err: AppError = new Error(
          `Item at index ${i}: ${field.label} must be a number`
        );
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        err.field = 'items';
        return { valid: false, error: err };
      }
      if ((value as number) < 0 || (value as number) > 99999) {
        const err: AppError = new Error(
          `Item at index ${i}: ${field.label} must be between 0 and 99999`
        );
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        err.field = 'items';
        return { valid: false, error: err };
      }
    }

    // Validate data_source
    if (!item.dataSource || !VALID_DATA_SOURCES.includes(item.dataSource)) {
      const err: AppError = new Error(
        `Item at index ${i}: dataSource must be 'usda_verified' or 'ai_estimated'`
      );
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      err.field = 'items';
      return { valid: false, error: err };
    }
  }

  return { valid: true };
}

/**
 * POST /
 * Save a confirmed meal entry with food items to the database.
 */
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { items, timestamp } = req.body;
    const userId = req.user!.id;

    // Validate timestamp
    if (!timestamp || typeof timestamp !== 'string') {
      const error: AppError = new Error('Timestamp is required and must be a string');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'timestamp';
      throw error;
    }

    const parsedTimestamp = new Date(timestamp);
    if (isNaN(parsedTimestamp.getTime())) {
      const error: AppError = new Error('Timestamp must be a valid ISO 8601 date string');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'timestamp';
      throw error;
    }

    // Validate food items
    const validation = validateFoodItems(items);
    if (!validation.valid) {
      throw validation.error;
    }

    // Insert meal entry
    const { data: mealEntry, error: mealError } = await supabase
      .from('meal_entries')
      .insert({ user_id: userId, logged_at: parsedTimestamp.toISOString() })
      .select('id, user_id, logged_at, created_at')
      .single();

    if (mealError || !mealEntry) {
      const error: AppError = new Error('Failed to save meal entry');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Insert food items
    const foodItemsToInsert = (items as FoodItemInput[]).map((item) => ({
      meal_entry_id: mealEntry.id,
      name: item.name,
      calories: item.calories,
      protein: item.protein,
      carbohydrates: item.carbohydrates,
      fat: item.fat,
      data_source: item.dataSource,
    }));

    const { data: savedFoodItems, error: itemsError } = await supabase
      .from('food_items')
      .insert(foodItemsToInsert)
      .select('id, name, calories, protein, carbohydrates, fat, data_source');

    if (itemsError || !savedFoodItems) {
      const error: AppError = new Error('Failed to save food items');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Return response
    res.status(201).json({
      id: mealEntry.id,
      userId: mealEntry.user_id,
      items: savedFoodItems.map((fi: any) => ({
        id: fi.id,
        name: fi.name,
        calories: fi.calories,
        protein: fi.protein,
        carbohydrates: fi.carbohydrates,
        fat: fi.fat,
        dataSource: fi.data_source,
      })),
      timestamp: mealEntry.logged_at,
      createdAt: mealEntry.created_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /
 * Retrieve meals for a date range. Query params: start, end (ISO date strings).
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { start, end } = req.query;
    const userId = req.user!.id;

    // Validate required params
    if (!start || !end) {
      const error: AppError = new Error('Both start and end query parameters are required');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = !start ? 'start' : 'end';
      throw error;
    }

    const startDate = new Date(start as string);
    const endDate = new Date(end as string);

    if (isNaN(startDate.getTime())) {
      const error: AppError = new Error('Start date must be a valid date string');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'start';
      throw error;
    }

    if (isNaN(endDate.getTime())) {
      const error: AppError = new Error('End date must be a valid date string');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'end';
      throw error;
    }

    // Validate end >= start
    if (endDate < startDate) {
      const error: AppError = new Error('End date must be greater than or equal to start date');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'end';
      throw error;
    }

    // Validate range <= 365 days
    const diffMs = endDate.getTime() - startDate.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    if (diffDays > 365) {
      const error: AppError = new Error('Date range must not exceed 365 days');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'end';
      throw error;
    }

    // Query meal entries for user within date range
    const { data: mealEntries, error: queryError } = await supabase
      .from('meal_entries')
      .select('id, user_id, logged_at, created_at, updated_at')
      .eq('user_id', userId)
      .gte('logged_at', startDate.toISOString())
      .lte('logged_at', endDate.toISOString())
      .order('logged_at', { ascending: false });

    if (queryError) {
      const error: AppError = new Error('Failed to retrieve meal history');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    if (!mealEntries || mealEntries.length === 0) {
      res.json([]);
      return;
    }

    // Fetch food items for all meal entries
    const mealIds = mealEntries.map((m: any) => m.id);
    const { data: foodItems, error: foodError } = await supabase
      .from('food_items')
      .select('id, meal_entry_id, name, calories, protein, carbohydrates, fat, data_source')
      .in('meal_entry_id', mealIds);

    if (foodError) {
      const error: AppError = new Error('Failed to retrieve food items');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Group food items by meal_entry_id
    const foodItemsByMealId: Record<string, any[]> = {};
    for (const fi of (foodItems || [])) {
      if (!foodItemsByMealId[fi.meal_entry_id]) {
        foodItemsByMealId[fi.meal_entry_id] = [];
      }
      foodItemsByMealId[fi.meal_entry_id].push({
        id: fi.id,
        name: fi.name,
        calories: fi.calories,
        protein: fi.protein,
        carbohydrates: fi.carbohydrates,
        fat: fi.fat,
        dataSource: fi.data_source,
      });
    }

    // Build response
    const response = mealEntries.map((meal: any) => ({
      id: meal.id,
      userId: meal.user_id,
      items: foodItemsByMealId[meal.id] || [],
      timestamp: meal.logged_at,
      createdAt: meal.created_at,
    }));

    res.json(response);
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /:id
 * Update a meal entry. Validates ownership and nutritional bounds.
 */
router.put('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const { items, timestamp } = req.body;
    const userId = req.user!.id;

    // Validate ownership
    const { data: existingMeal, error: fetchError } = await supabase
      .from('meal_entries')
      .select('id, user_id')
      .eq('id', id)
      .single();

    if (fetchError || !existingMeal) {
      const error: AppError = new Error('Meal entry not found');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    if (existingMeal.user_id !== userId) {
      const error: AppError = new Error('You do not have permission to modify this meal');
      error.statusCode = 403;
      error.code = 'FORBIDDEN';
      throw error;
    }

    // Validate food items
    const validation = validateFoodItems(items);
    if (!validation.valid) {
      throw validation.error;
    }

    // Update timestamp if provided
    if (timestamp) {
      const parsedTimestamp = new Date(timestamp);
      if (isNaN(parsedTimestamp.getTime())) {
        const error: AppError = new Error('Timestamp must be a valid ISO 8601 date string');
        error.statusCode = 400;
        error.code = 'VALIDATION_ERROR';
        error.field = 'timestamp';
        throw error;
      }

      await supabase
        .from('meal_entries')
        .update({ logged_at: parsedTimestamp.toISOString(), updated_at: new Date().toISOString() })
        .eq('id', id);
    } else {
      await supabase
        .from('meal_entries')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', id);
    }

    // Delete old food items
    const { error: deleteError } = await supabase
      .from('food_items')
      .delete()
      .eq('meal_entry_id', id);

    if (deleteError) {
      const error: AppError = new Error('Failed to update meal entry');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Insert new food items
    const foodItemsToInsert = (items as FoodItemInput[]).map((item) => ({
      meal_entry_id: id,
      name: item.name,
      calories: item.calories,
      protein: item.protein,
      carbohydrates: item.carbohydrates,
      fat: item.fat,
      data_source: item.dataSource,
    }));

    const { data: savedFoodItems, error: insertError } = await supabase
      .from('food_items')
      .insert(foodItemsToInsert)
      .select('id, name, calories, protein, carbohydrates, fat, data_source');

    if (insertError || !savedFoodItems) {
      const error: AppError = new Error('Failed to update food items');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    // Fetch updated meal entry
    const { data: updatedMeal, error: updatedError } = await supabase
      .from('meal_entries')
      .select('id, user_id, logged_at, created_at, updated_at')
      .eq('id', id)
      .single();

    if (updatedError || !updatedMeal) {
      const error: AppError = new Error('Failed to retrieve updated meal entry');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    res.json({
      id: updatedMeal.id,
      userId: updatedMeal.user_id,
      items: savedFoodItems.map((fi: any) => ({
        id: fi.id,
        name: fi.name,
        calories: fi.calories,
        protein: fi.protein,
        carbohydrates: fi.carbohydrates,
        fat: fi.fat,
        dataSource: fi.data_source,
      })),
      timestamp: updatedMeal.logged_at,
      createdAt: updatedMeal.created_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /:id
 * Delete a meal entry. Validates ownership. Food items cascade-delete.
 */
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const userId = req.user!.id;

    // Validate ownership
    const { data: existingMeal, error: fetchError } = await supabase
      .from('meal_entries')
      .select('id, user_id')
      .eq('id', id)
      .single();

    if (fetchError || !existingMeal) {
      const error: AppError = new Error('Meal entry not found');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    if (existingMeal.user_id !== userId) {
      const error: AppError = new Error('You do not have permission to delete this meal');
      error.statusCode = 403;
      error.code = 'FORBIDDEN';
      throw error;
    }

    // Delete meal entry (food items cascade)
    const { error: deleteError } = await supabase
      .from('meal_entries')
      .delete()
      .eq('id', id);

    if (deleteError) {
      const error: AppError = new Error('Failed to delete meal entry');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

export default router;
