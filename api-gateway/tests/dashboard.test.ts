import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import app from '../src/app';

// Mock Supabase client
const mockFromFn = jest.fn();

jest.mock('../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

/**
 * Helper to mock session middleware (simulate authenticated user)
 */
function mockAuthenticatedSession() {
  const sessionData = {
    id: 'session-uuid',
    user_id: 'user-uuid-123',
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    last_activity: new Date().toISOString(),
  };

  const userData = {
    id: 'user-uuid-123',
    email: 'test@example.com',
  };

  return { sessionData, userData };
}

/**
 * Sets up the mock to handle session auth and then a specific table query
 */
function setupMocks(options: {
  foodItems?: any[] | null;
  foodItemsError?: any;
  goalData?: any | null;
  goalError?: any;
}) {
  const { sessionData, userData } = mockAuthenticatedSession();

  mockFromFn.mockImplementation((table: any) => {
    if (table === 'sessions') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: sessionData, error: null } as never),
          }),
        }),
        update: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
        }),
      };
    }
    if (table === 'users') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: userData, error: null } as never),
          }),
        }),
      };
    }
    if (table === 'food_items') {
      const mockChain = {
        select: jest.fn().mockReturnValue({
          gte: jest.fn().mockReturnValue({
            lt: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({
                data: options.foodItems !== undefined ? options.foodItems : [],
                error: options.foodItemsError || null,
              } as never),
            }),
          }),
        }),
      };
      return mockChain;
    }
    if (table === 'daily_goals') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({
              data: options.goalData !== undefined ? options.goalData : null,
              error: options.goalError || (options.goalData ? null : { code: 'PGRST116' }),
            } as never),
          }),
        }),
      };
    }
    return {};
  });
}

describe('GET /api/dashboard/summary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Validation', () => {
    it('should return 401 when no session token is provided', async () => {
      mockFromFn.mockImplementation(() => ({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
          }),
        }),
      }));

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York');

      expect(response.status).toBe(401);
    });

    it('should return 400 when date parameter is missing', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/summary?tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('date');
    });

    it('should return 400 when date parameter is invalid format', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/summary?date=15-01-2024&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('date');
    });

    it('should return 400 when timezone parameter is missing', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('tz');
    });

    it('should return 400 when timezone is invalid', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=Invalid/Timezone')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('tz');
    });
  });

  describe('Daily totals calculation', () => {
    it('should return zero totals when no meals are logged', async () => {
      setupMocks({ foodItems: [], goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        date: '2024-01-15',
        totalCalories: 0,
        totalProtein: 0,
        totalCarbohydrates: 0,
        totalFat: 0,
        goal: null,
        goalProgress: null,
      });
    });

    it('should sum nutritional values from food items', async () => {
      const foodItems = [
        { calories: 300, protein: 25.5, carbohydrates: 30.2, fat: 10.1, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T12:00:00Z' } },
        { calories: 200, protein: 15.3, carbohydrates: 20.5, fat: 8.7, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T18:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.totalCalories).toBe(500);
      expect(response.body.totalProtein).toBe(40.8);
      expect(response.body.totalCarbohydrates).toBe(50.7);
      expect(response.body.totalFat).toBe(18.8);
    });

    it('should handle single food item', async () => {
      const foodItems = [
        { calories: 450, protein: 35.0, carbohydrates: 40.0, fat: 15.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T12:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.totalCalories).toBe(450);
      expect(response.body.totalProtein).toBe(35.0);
      expect(response.body.totalCarbohydrates).toBe(40.0);
      expect(response.body.totalFat).toBe(15.0);
    });
  });

  describe('Goal and progress', () => {
    it('should include goal and progress when goal exists', async () => {
      const foodItems = [
        { calories: 1000, protein: 50.0, carbohydrates: 100.0, fat: 40.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 100.0,
        carbohydrates: 250.0,
        fat: 80.0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goal).toEqual(goalData);
      expect(response.body.goalProgress).toEqual({
        caloriesPercent: 50,
        proteinPercent: 50,
        carbohydratesPercent: 40,
        fatPercent: 50,
      });
    });

    it('should return null goal and progress when no goal is set', async () => {
      setupMocks({ foodItems: [], goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goal).toBeNull();
      expect(response.body.goalProgress).toBeNull();
    });

    it('should round progress percentage to nearest whole number', async () => {
      const foodItems = [
        { calories: 333, protein: 33.3, carbohydrates: 66.6, fat: 22.2, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 100.0,
        carbohydrates: 250.0,
        fat: 80.0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // 333/2000 * 100 = 16.65 → 17
      expect(response.body.goalProgress.caloriesPercent).toBe(17);
      // 33.3/100 * 100 = 33.3 → 33
      expect(response.body.goalProgress.proteinPercent).toBe(33);
      // 66.6/250 * 100 = 26.64 → 27
      expect(response.body.goalProgress.carbohydratesPercent).toBe(27);
      // 22.2/80 * 100 = 27.75 → 28
      expect(response.body.goalProgress.fatPercent).toBe(28);
    });

    it('should handle zero goal values without division errors', async () => {
      const foodItems = [
        { calories: 500, protein: 25.0, carbohydrates: 50.0, fat: 20.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-01-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 0,
        carbohydrates: 250.0,
        fat: 0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goalProgress.proteinPercent).toBe(0);
      expect(response.body.goalProgress.fatPercent).toBe(0);
    });
  });

  describe('Error handling', () => {
    it('should return 503 when database query fails', async () => {
      setupMocks({ foodItems: null, foodItemsError: { message: 'Connection error' } });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-01-15&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('DATABASE_ERROR');
    });
  });
});

describe('GET /api/dashboard/history', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Validation', () => {
    it('should return 401 when no session token is provided', async () => {
      mockFromFn.mockImplementation(() => ({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
          }),
        }),
      }));

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York');

      expect(response.status).toBe(401);
    });

    it('should return 400 when days parameter is missing', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('days');
    });

    it('should return 400 when days is not 7, 14, or 30', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=10&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('days');
    });

    it('should return 400 when timezone is missing', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('tz');
    });

    it('should return 400 when timezone is invalid', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=Bad/Zone')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('tz');
    });

    it('should accept days=7', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
    });

    it('should accept days=14', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=14&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
    });

    it('should accept days=30', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=30&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
    });
  });

  describe('History data', () => {
    it('should return array of daily calorie totals', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBe(7);
      // Each entry should have date and totalCalories
      for (const entry of response.body) {
        expect(entry).toHaveProperty('date');
        expect(entry).toHaveProperty('totalCalories');
        expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(typeof entry.totalCalories).toBe('number');
      }
    });

    it('should return zero calories for days with no meals', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      for (const entry of response.body) {
        expect(entry.totalCalories).toBe(0);
      }
    });

    it('should aggregate calories from food items to correct dates', async () => {
      // Get today's date in America/New_York
      const today = new Date();
      const todayStr = today.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

      const foodItems = [
        { calories: 300, meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
        { calories: 200, meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
      ];

      setupMocks({ foodItems });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // Find today's entry
      const todayEntry = response.body.find((e: any) => e.date === todayStr);
      expect(todayEntry).toBeDefined();
      expect(todayEntry.totalCalories).toBe(500);
    });
  });

  describe('Error handling', () => {
    it('should return 503 when database query fails', async () => {
      setupMocks({ foodItems: null, foodItemsError: { message: 'Connection error' } });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('DATABASE_ERROR');
    });
  });
});
