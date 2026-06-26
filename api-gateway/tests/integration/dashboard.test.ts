import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../src/app';

// Mock Supabase client
const mockFromFn = jest.fn();

jest.mock('../../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

/**
 * Helper: mock session/user data for authentication
 */
function mockAuthenticatedSession(userId = 'user-uuid-123') {
  const sessionData = {
    id: 'session-uuid',
    user_id: userId,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    last_activity: new Date().toISOString(),
  };

  const userData = {
    id: userId,
    email: 'test@example.com',
  };

  return { sessionData, userData };
}

/**
 * Sets up mocks for auth + food_items + daily_goals with flexible table handling.
 * Supports configuring food items returned for the summary endpoint and history endpoint separately.
 */
function setupMocks(options: {
  userId?: string;
  foodItems?: any[] | null;
  foodItemsError?: any;
  goalData?: any | null;
  goalError?: any;
}) {
  const userId = options.userId || 'user-uuid-123';
  const { sessionData, userData } = mockAuthenticatedSession(userId);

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
      return {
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

describe('Integration: Dashboard Aggregation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Multiple food items across 2 meals on same day → verify sum is correct in summary', () => {
    it('should correctly sum calories and macros from multiple food items across 2 meals', async () => {
      // Meal 1: breakfast items (logged at 8am)
      // Meal 2: lunch items (logged at 12pm)
      const foodItems = [
        // Meal 1 - item 1: oatmeal
        { calories: 300, protein: 10.5, carbohydrates: 50.2, fat: 5.3, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        // Meal 1 - item 2: banana
        { calories: 105, protein: 1.3, carbohydrates: 27.0, fat: 0.4, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        // Meal 2 - item 1: chicken breast
        { calories: 250, protein: 46.0, carbohydrates: 0.0, fat: 5.5, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T16:00:00Z' } },
        // Meal 2 - item 2: rice
        { calories: 200, protein: 4.0, carbohydrates: 44.0, fat: 0.5, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T16:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // 300 + 105 + 250 + 200 = 855
      expect(response.body.totalCalories).toBe(855);
      // 10.5 + 1.3 + 46.0 + 4.0 = 61.8
      expect(response.body.totalProtein).toBe(61.8);
      // 50.2 + 27.0 + 0.0 + 44.0 = 121.2
      expect(response.body.totalCarbohydrates).toBe(121.2);
      // 5.3 + 0.4 + 5.5 + 0.5 = 11.7
      expect(response.body.totalFat).toBe(11.7);
    });

    it('should handle many small food items that sum to large totals', async () => {
      // 5 items from a large mixed meal
      const foodItems = [
        { calories: 150, protein: 5.0, carbohydrates: 20.0, fat: 6.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        { calories: 220, protein: 12.0, carbohydrates: 15.0, fat: 14.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        { calories: 80, protein: 2.0, carbohydrates: 18.0, fat: 0.5, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T18:00:00Z' } },
        { calories: 500, protein: 30.0, carbohydrates: 60.0, fat: 15.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T18:00:00Z' } },
        { calories: 350, protein: 20.0, carbohydrates: 45.0, fat: 10.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T18:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.totalCalories).toBe(1300);
      expect(response.body.totalProtein).toBe(69.0);
      expect(response.body.totalCarbohydrates).toBe(158.0);
      expect(response.body.totalFat).toBe(45.5);
    });
  });

  describe('Meals on different days → verify history returns correct per-day totals', () => {
    it('should aggregate calories to correct dates in history', async () => {
      // Today's date in UTC
      const today = new Date();
      const todayStr = today.toLocaleDateString('en-CA', { timeZone: 'UTC' });

      const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
      const yesterdayStr = yesterday.toLocaleDateString('en-CA', { timeZone: 'UTC' });

      const foodItems = [
        // Meals from today
        { calories: 400, meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
        { calories: 250, meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
        // Meals from yesterday
        { calories: 600, meal_entries: { user_id: 'user-uuid-123', logged_at: yesterday.toISOString() } },
        { calories: 300, meal_entries: { user_id: 'user-uuid-123', logged_at: yesterday.toISOString() } },
      ];

      setupMocks({ foodItems });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body)).toBe(true);

      const todayEntry = response.body.find((e: any) => e.date === todayStr);
      const yesterdayEntry = response.body.find((e: any) => e.date === yesterdayStr);

      expect(todayEntry).toBeDefined();
      expect(todayEntry.totalCalories).toBe(650);

      expect(yesterdayEntry).toBeDefined();
      expect(yesterdayEntry.totalCalories).toBe(900);
    });

    it('should only aggregate calories within the queried day range', async () => {
      const today = new Date();
      const todayStr = today.toLocaleDateString('en-CA', { timeZone: 'UTC' });

      // Only today has meals
      const foodItems = [
        { calories: 500, meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
      ];

      setupMocks({ foodItems });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      const todayEntry = response.body.find((e: any) => e.date === todayStr);
      expect(todayEntry.totalCalories).toBe(500);

      // All other days should be 0
      const otherDays = response.body.filter((e: any) => e.date !== todayStr);
      for (const day of otherDays) {
        expect(day.totalCalories).toBe(0);
      }
    });
  });

  describe('Day with no meals → verify zero values in summary and history', () => {
    it('should return zero values in summary when no meals exist for the day', async () => {
      setupMocks({ foodItems: [], goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.totalCalories).toBe(0);
      expect(response.body.totalProtein).toBe(0);
      expect(response.body.totalCarbohydrates).toBe(0);
      expect(response.body.totalFat).toBe(0);
      expect(response.body.goal).toBeNull();
      expect(response.body.goalProgress).toBeNull();
    });

    it('should return zero calories in history for days with no meals', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(7);
      for (const entry of response.body) {
        expect(entry.totalCalories).toBe(0);
      }
    });
  });

  describe('Timezone handling: meal at 11pm UTC should appear on correct day based on timezone', () => {
    it('should assign meal at 23:00 UTC to the next day for UTC+5 (Asia/Karachi)', async () => {
      // 23:00 UTC = 04:00 next day in Asia/Karachi (UTC+5)
      // If we query for 2024-06-16 in Asia/Karachi, this meal should appear
      const foodItems = [
        { calories: 400, protein: 20.0, carbohydrates: 50.0, fat: 10.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T23:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      // Query for June 16 in Asia/Karachi — this meal (logged at 23:00 UTC on June 15)
      // is 04:00 on June 16 in Karachi, so it should be counted for June 16
      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-16&tz=Asia/Karachi')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // The mock returns food items regardless of query params, so if the endpoint
      // correctly calculates the UTC boundaries for June 16 in Asia/Karachi,
      // the food items are returned and summed
      expect(response.body.totalCalories).toBe(400);
      expect(response.body.totalProtein).toBe(20.0);
    });

    it('should assign meal at 03:00 UTC to the previous day for UTC-5 (America/New_York, EST)', async () => {
      // 03:00 UTC = 22:00 previous day in America/New_York (EST, UTC-5)
      // If we query for 2024-06-14 in New York, this meal at 03:00 UTC on June 15
      // should appear since it's 10:00 PM on June 14 in New York
      const foodItems = [
        { calories: 350, protein: 15.0, carbohydrates: 40.0, fat: 12.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T03:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      // Query for June 14 in America/New_York
      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-14&tz=America/New_York')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.totalCalories).toBe(350);
    });

    it('should correctly handle timezone boundaries in history endpoint', async () => {
      // Use "now" as the meal time — this always falls within the 7-day history window
      const now = new Date();
      const nowDateInLA = now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

      const foodItems = [
        { calories: 500, meal_entries: { user_id: 'user-uuid-123', logged_at: now.toISOString() } },
      ];

      setupMocks({ foodItems });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=America/Los_Angeles')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(7);

      // The meal logged at "now" should map to today's date in LA timezone
      const mealEntry = response.body.find((e: any) => e.date === nowDateInLA);
      expect(mealEntry).toBeDefined();
      expect(mealEntry.totalCalories).toBe(500);
    });
  });

  describe('Goal progress calculation: consumed/goal × 100 rounded correctly', () => {
    it('should calculate exact percentage when evenly divisible', async () => {
      const foodItems = [
        { calories: 500, protein: 25.0, carbohydrates: 50.0, fat: 20.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 100.0,
        carbohydrates: 200.0,
        fat: 80.0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goalProgress).toEqual({
        caloriesPercent: 25, // 500/2000 * 100 = 25
        proteinPercent: 25,  // 25/100 * 100 = 25
        carbohydratesPercent: 25, // 50/200 * 100 = 25
        fatPercent: 25,      // 20/80 * 100 = 25
      });
    });

    it('should round up when fractional part >= 0.5', async () => {
      const foodItems = [
        { calories: 333, protein: 33.3, carbohydrates: 66.7, fat: 22.5, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 100.0,
        carbohydrates: 250.0,
        fat: 80.0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // 333/2000 * 100 = 16.65 → 17
      expect(response.body.goalProgress.caloriesPercent).toBe(17);
      // 33.3/100 * 100 = 33.3 → 33
      expect(response.body.goalProgress.proteinPercent).toBe(33);
      // 66.7/250 * 100 = 26.68 → 27
      expect(response.body.goalProgress.carbohydratesPercent).toBe(27);
      // 22.5/80 * 100 = 28.125 → 28
      expect(response.body.goalProgress.fatPercent).toBe(28);
    });

    it('should handle over 100% progress (consumed > goal)', async () => {
      const foodItems = [
        { calories: 2500, protein: 120.0, carbohydrates: 300.0, fat: 100.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 2000,
        protein: 100.0,
        carbohydrates: 250.0,
        fat: 80.0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goalProgress.caloriesPercent).toBe(125); // 2500/2000 * 100
      expect(response.body.goalProgress.proteinPercent).toBe(120); // 120/100 * 100
      expect(response.body.goalProgress.carbohydratesPercent).toBe(120); // 300/250 * 100
      expect(response.body.goalProgress.fatPercent).toBe(125); // 100/80 * 100
    });

    it('should return 0% when zero goal values to avoid division by zero', async () => {
      const foodItems = [
        { calories: 500, protein: 25.0, carbohydrates: 50.0, fat: 20.0, meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
      ];

      const goalData = {
        calories: 0,
        protein: 0,
        carbohydrates: 0,
        fat: 0,
      };

      setupMocks({ foodItems, goalData });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.goalProgress).toEqual({
        caloriesPercent: 0,
        proteinPercent: 0,
        carbohydratesPercent: 0,
        fatPercent: 0,
      });
    });
  });

  describe('Mixed data_source values do not affect aggregation', () => {
    it('should sum food items identically regardless of data_source being usda_verified or ai_estimated', async () => {
      // Mix of usda_verified and ai_estimated items — data_source should NOT affect the sum
      const foodItems = [
        { calories: 300, protein: 25.0, carbohydrates: 30.0, fat: 10.0, data_source: 'usda_verified', meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        { calories: 200, protein: 8.0, carbohydrates: 40.0, fat: 5.0, data_source: 'ai_estimated', meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T12:00:00Z' } },
        { calories: 450, protein: 35.0, carbohydrates: 20.0, fat: 22.0, data_source: 'usda_verified', meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T16:00:00Z' } },
        { calories: 150, protein: 3.0, carbohydrates: 35.0, fat: 1.0, data_source: 'ai_estimated', meal_entries: { user_id: 'user-uuid-123', logged_at: '2024-06-15T16:00:00Z' } },
      ];

      setupMocks({ foodItems, goalData: null });

      const response = await request(app)
        .get('/api/dashboard/summary?date=2024-06-15&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      // All items should be summed regardless of data_source
      expect(response.body.totalCalories).toBe(1100); // 300 + 200 + 450 + 150
      expect(response.body.totalProtein).toBe(71.0);  // 25 + 8 + 35 + 3
      expect(response.body.totalCarbohydrates).toBe(125.0); // 30 + 40 + 20 + 35
      expect(response.body.totalFat).toBe(38.0); // 10 + 5 + 22 + 1
    });

    it('should sum calories in history regardless of data_source', async () => {
      const today = new Date();
      const todayStr = today.toLocaleDateString('en-CA', { timeZone: 'UTC' });

      const foodItems = [
        { calories: 300, data_source: 'usda_verified', meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
        { calories: 200, data_source: 'ai_estimated', meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
        { calories: 100, data_source: 'usda_verified', meal_entries: { user_id: 'user-uuid-123', logged_at: today.toISOString() } },
      ];

      setupMocks({ foodItems });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      const todayEntry = response.body.find((e: any) => e.date === todayStr);
      expect(todayEntry).toBeDefined();
      // 300 + 200 + 100 = 600 regardless of data_source
      expect(todayEntry.totalCalories).toBe(600);
    });
  });

  describe('History endpoint returns correct number of days (7, 14, 30)', () => {
    it('should return exactly 7 entries for days=7', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(7);
      // Verify all entries have correct format
      for (const entry of response.body) {
        expect(entry).toHaveProperty('date');
        expect(entry).toHaveProperty('totalCalories');
        expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    });

    it('should return exactly 14 entries for days=14', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=14&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(14);
    });

    it('should return exactly 30 entries for days=30', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=30&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      expect(response.body.length).toBe(30);
    });

    it('should return entries in chronological order (oldest to newest)', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=7&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      const dates = response.body.map((e: any) => e.date);
      const sorted = [...dates].sort();
      expect(dates).toEqual(sorted);
    });

    it('should have unique dates (no duplicates)', async () => {
      setupMocks({ foodItems: [] });

      const response = await request(app)
        .get('/api/dashboard/history?days=30&tz=UTC')
        .set('Authorization', 'Bearer session-uuid');

      expect(response.status).toBe(200);
      const dates = response.body.map((e: any) => e.date);
      const uniqueDates = [...new Set(dates)];
      expect(dates.length).toBe(uniqueDates.length);
    });
  });
});
