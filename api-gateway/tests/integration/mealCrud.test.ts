import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../src/app';

/**
 * Integration tests for Meal CRUD operations with mocked Supabase.
 * Tests the full create → read → update → delete flow, ownership validation,
 * data_source field persistence, and date range query ordering.
 *
 * Validates: Requirements 2.1, 2.3, 7.1–7.7, 9.11
 */

// Mock Supabase client
const mockFromFn = jest.fn();

jest.mock('../../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

// --- Helpers ---

const USER_A = { id: 'user-a-uuid', email: 'usera@example.com' };
const USER_B = { id: 'user-b-uuid', email: 'userb@example.com' };
const SESSION_A = 'session-a-uuid';
const SESSION_B = 'session-b-uuid';

function createSessionData(sessionId: string, userId: string) {
  return {
    id: sessionId,
    user_id: userId,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    last_activity: new Date().toISOString(),
  };
}

/**
 * In-memory store simulating Supabase tables for integration-level flows.
 */
interface MealEntry {
  id: string;
  user_id: string;
  logged_at: string;
  created_at: string;
  updated_at: string;
}

interface FoodItem {
  id: string;
  meal_entry_id: string;
  name: string;
  calories: number;
  protein: number;
  carbohydrates: number;
  fat: number;
  data_source: string;
}

let mealStore: MealEntry[] = [];
let foodItemStore: FoodItem[] = [];
let nextMealId = 1;
let nextFoodId = 1;

function resetStores() {
  mealStore = [];
  foodItemStore = [];
  nextMealId = 1;
  nextFoodId = 1;
}

/**
 * Sets up Supabase mock that uses in-memory stores to simulate real DB behavior.
 * Supports both User A and User B sessions.
 */
function setupIntegrationMocks() {
  mockFromFn.mockImplementation((...args: unknown[]) => {
    const table = args[0] as string;
    if (table === 'sessions') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockImplementation((...eqArgs: unknown[]) => ({
            single: jest.fn().mockImplementation(() => {
              const val = eqArgs[1] as string;
              if (val === SESSION_A) {
                return Promise.resolve({ data: createSessionData(SESSION_A, USER_A.id), error: null });
              }
              if (val === SESSION_B) {
                return Promise.resolve({ data: createSessionData(SESSION_B, USER_B.id), error: null });
              }
              return Promise.resolve({ data: null, error: { code: 'PGRST116' } });
            }),
          })),
        }),
        update: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
        }),
      };
    }

    if (table === 'users') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockImplementation((...eqArgs: unknown[]) => ({
            single: jest.fn().mockImplementation(() => {
              const val = eqArgs[1] as string;
              if (val === USER_A.id) {
                return Promise.resolve({ data: USER_A, error: null });
              }
              if (val === USER_B.id) {
                return Promise.resolve({ data: USER_B, error: null });
              }
              return Promise.resolve({ data: null, error: { code: 'PGRST116' } });
            }),
          })),
        }),
      };
    }

    if (table === 'meal_entries') {
      return buildMealEntriesMock();
    }

    if (table === 'food_items') {
      return buildFoodItemsMock();
    }

    return {};
  });
}

function buildMealEntriesMock() {
  const chainable: any = {};

  // INSERT - create meal entry
  chainable.insert = jest.fn().mockImplementation((...args: unknown[]) => ({
    select: jest.fn().mockImplementation(() => ({
      single: jest.fn().mockImplementation(() => {
        const data = args[0] as any;
        const now = new Date().toISOString();
        const entry: MealEntry = {
          id: `meal-${nextMealId++}`,
          user_id: data.user_id,
          logged_at: data.logged_at,
          created_at: now,
          updated_at: now,
        };
        mealStore.push(entry);
        return Promise.resolve({
          data: { id: entry.id, user_id: entry.user_id, logged_at: entry.logged_at, created_at: entry.created_at },
          error: null,
        });
      }),
    })),
  }));

  // SELECT - used for ownership checks (single) and list queries (with filters)
  chainable.select = jest.fn().mockImplementation(() => {
    const selectChain: any = {};
    selectChain.eq = jest.fn().mockImplementation((...eqArgs: unknown[]) => {
      const col = eqArgs[0] as string;
      const val = eqArgs[1] as string;
      const eqChain: any = {};

      // Single lookup (ownership check)
      eqChain.single = jest.fn().mockImplementation(() => {
        let entry: MealEntry | undefined;
        if (col === 'id') {
          entry = mealStore.find((m) => m.id === val);
        }
        if (!entry) {
          return Promise.resolve({ data: null, error: { code: 'PGRST116' } });
        }
        return Promise.resolve({ data: entry, error: null });
      });

      // For GET list queries: .eq('user_id', ...).gte(...).lte(...).order(...)
      eqChain.gte = jest.fn().mockImplementation((...gteArgs: unknown[]) => {
        const gteVal = gteArgs[1] as string;
        const gteChain: any = {};
        gteChain.lte = jest.fn().mockImplementation((...lteArgs: unknown[]) => {
          const lteVal = lteArgs[1] as string;
          const lteChain: any = {};
          lteChain.order = jest.fn().mockImplementation(() => {
            // Filter meals by user_id, date range, order desc
            const filtered = mealStore
              .filter(
                (m) =>
                  m.user_id === val &&
                  m.logged_at >= gteVal &&
                  m.logged_at <= lteVal
              )
              .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime());
            return Promise.resolve({ data: filtered, error: null });
          });
          return lteChain;
        });
        return gteChain;
      });

      // Nested .eq for other filters
      eqChain.eq = jest.fn().mockReturnValue(eqChain);

      return eqChain;
    });
    return selectChain;
  });

  // UPDATE
  chainable.update = jest.fn().mockImplementation((...updateArgs: unknown[]) => ({
    eq: jest.fn().mockImplementation((...eqArgs: unknown[]) => {
      const updateData = updateArgs[0] as any;
      const val = eqArgs[1] as string;
      const entry = mealStore.find((m) => m.id === val);
      if (entry) {
        if (updateData.logged_at) entry.logged_at = updateData.logged_at;
        entry.updated_at = updateData.updated_at || new Date().toISOString();
      }
      return Promise.resolve({ data: null, error: null });
    }),
  }));

  // DELETE
  chainable.delete = jest.fn().mockImplementation(() => ({
    eq: jest.fn().mockImplementation((...eqArgs: unknown[]) => {
      const val = eqArgs[1] as string;
      const idx = mealStore.findIndex((m) => m.id === val);
      if (idx !== -1) {
        mealStore.splice(idx, 1);
        // Cascade delete food items
        foodItemStore = foodItemStore.filter((fi) => fi.meal_entry_id !== val);
      }
      return Promise.resolve({ data: null, error: null });
    }),
  }));

  return chainable;
}

function buildFoodItemsMock() {
  const chainable: any = {};

  // INSERT
  chainable.insert = jest.fn().mockImplementation((...args: unknown[]) => ({
    select: jest.fn().mockImplementation(() => {
      const items = args[0] as any[];
      const saved = items.map((item) => {
        const fi: FoodItem = {
          id: `food-${nextFoodId++}`,
          meal_entry_id: item.meal_entry_id,
          name: item.name,
          calories: item.calories,
          protein: item.protein,
          carbohydrates: item.carbohydrates,
          fat: item.fat,
          data_source: item.data_source,
        };
        foodItemStore.push(fi);
        return fi;
      });
      return Promise.resolve({ data: saved, error: null });
    }),
  }));

  // SELECT with .in() for fetching food items by meal IDs
  chainable.select = jest.fn().mockReturnValue({
    in: jest.fn().mockImplementation((...inArgs: unknown[]) => {
      const mealIds = inArgs[1] as string[];
      const items = foodItemStore.filter((fi) => mealIds.includes(fi.meal_entry_id));
      return Promise.resolve({ data: items, error: null });
    }),
  });

  // DELETE
  chainable.delete = jest.fn().mockImplementation(() => ({
    eq: jest.fn().mockImplementation((...eqArgs: unknown[]) => {
      const val = eqArgs[1] as string;
      foodItemStore = foodItemStore.filter((fi) => fi.meal_entry_id !== val);
      return Promise.resolve({ data: null, error: null });
    }),
  }));

  return chainable;
}

// --- Test Suites ---

describe('Integration: Meal CRUD with Supabase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetStores();
    setupIntegrationMocks();
  });

  describe('Scenario 1: Create meal → read back → verify all fields including data_source', () => {
    it('should create a meal and read it back with all fields preserved', async () => {
      // Create meal
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Grilled Chicken',
              calories: 250,
              protein: 40.5,
              carbohydrates: 2.0,
              fat: 8.3,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;
      expect(mealId).toBeDefined();
      expect(createResponse.body.userId).toBe(USER_A.id);
      expect(createResponse.body.items).toHaveLength(1);
      expect(createResponse.body.items[0].name).toBe('Grilled Chicken');
      expect(createResponse.body.items[0].calories).toBe(250);
      expect(createResponse.body.items[0].protein).toBe(40.5);
      expect(createResponse.body.items[0].carbohydrates).toBe(2.0);
      expect(createResponse.body.items[0].fat).toBe(8.3);
      expect(createResponse.body.items[0].dataSource).toBe('usda_verified');
      expect(createResponse.body.timestamp).toBe('2024-03-15T12:00:00.000Z');
      expect(createResponse.body.createdAt).toBeDefined();

      // Read back via GET
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-01T00:00:00.000Z&end=2024-03-31T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body).toHaveLength(1);
      expect(getResponse.body[0].id).toBe(mealId);
      expect(getResponse.body[0].userId).toBe(USER_A.id);
      expect(getResponse.body[0].items).toHaveLength(1);
      expect(getResponse.body[0].items[0].dataSource).toBe('usda_verified');
      expect(getResponse.body[0].items[0].calories).toBe(250);
      expect(getResponse.body[0].items[0].protein).toBe(40.5);
    });
  });

  describe('Scenario 2: Create meal → update items → verify data_source preserved on unchanged items', () => {
    it('should preserve data_source through meal edits', async () => {
      // Create meal with usda_verified item
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Apple',
              calories: 95,
              protein: 0.5,
              carbohydrates: 25.1,
              fat: 0.3,
              dataSource: 'usda_verified',
            },
            {
              name: 'Custom Smoothie',
              calories: 180,
              protein: 5.0,
              carbohydrates: 30.0,
              fat: 4.0,
              dataSource: 'ai_estimated',
            },
          ],
          timestamp: '2024-03-15T08:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // Update meal - change smoothie calories, keep data_source the same
      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Apple',
              calories: 95,
              protein: 0.5,
              carbohydrates: 25.1,
              fat: 0.3,
              dataSource: 'usda_verified',
            },
            {
              name: 'Custom Smoothie',
              calories: 200,
              protein: 6.0,
              carbohydrates: 32.0,
              fat: 4.5,
              dataSource: 'ai_estimated',
            },
          ],
        });

      expect(updateResponse.status).toBe(200);
      expect(updateResponse.body.items).toHaveLength(2);

      // Verify data_source preserved for both items
      const apple = updateResponse.body.items.find((i: any) => i.name === 'Apple');
      const smoothie = updateResponse.body.items.find((i: any) => i.name === 'Custom Smoothie');
      expect(apple.dataSource).toBe('usda_verified');
      expect(smoothie.dataSource).toBe('ai_estimated');
      // Verify updated nutritional values
      expect(smoothie.calories).toBe(200);
      expect(smoothie.protein).toBe(6.0);
    });
  });

  describe('Scenario 3: Create meal → delete → verify 204 response', () => {
    it('should create and then delete a meal returning 204', async () => {
      // Create meal
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Toast',
              calories: 120,
              protein: 3.0,
              carbohydrates: 20.0,
              fat: 2.5,
              dataSource: 'ai_estimated',
            },
          ],
          timestamp: '2024-03-15T07:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // Delete meal
      const deleteResponse = await request(app)
        .delete(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(deleteResponse.status).toBe(204);

      // Verify meal no longer appears in list
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-01T00:00:00.000Z&end=2024-03-31T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body).toHaveLength(0);
    });
  });

  describe('Scenario 4: User A creates meal → User B tries to access → 403', () => {
    it('should prevent User B from updating User A meal', async () => {
      // User A creates a meal
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Steak',
              calories: 400,
              protein: 45.0,
              carbohydrates: 0.0,
              fat: 22.0,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T19:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // User B tries to update User A's meal
      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_B}`)
        .send({
          items: [
            {
              name: 'Hacked Item',
              calories: 0,
              protein: 0,
              carbohydrates: 0,
              fat: 0,
              dataSource: 'ai_estimated',
            },
          ],
        });

      expect(updateResponse.status).toBe(403);
      expect(updateResponse.body.error.code).toBe('FORBIDDEN');
    });

    it('should prevent User B from deleting User A meal', async () => {
      // User A creates a meal
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Pasta',
              calories: 350,
              protein: 12.0,
              carbohydrates: 60.0,
              fat: 8.0,
              dataSource: 'ai_estimated',
            },
          ],
          timestamp: '2024-03-15T13:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // User B tries to delete User A's meal
      const deleteResponse = await request(app)
        .delete(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_B}`);

      expect(deleteResponse.status).toBe(403);
      expect(deleteResponse.body.error.code).toBe('FORBIDDEN');
    });

    it('should not return User A meals in User B list query', async () => {
      // User A creates a meal
      await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Salad',
              calories: 150,
              protein: 5.0,
              carbohydrates: 10.0,
              fat: 8.0,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      // User B queries meals for same date range
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-01T00:00:00.000Z&end=2024-03-31T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_B}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body).toHaveLength(0);
    });
  });

  describe('Scenario 5: Create meal with mixed data_source → read back → verify both preserved', () => {
    it('should preserve mixed usda_verified and ai_estimated data sources', async () => {
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Banana',
              calories: 105,
              protein: 1.3,
              carbohydrates: 27.0,
              fat: 0.4,
              dataSource: 'usda_verified',
            },
            {
              name: 'Homemade Granola',
              calories: 300,
              protein: 8.0,
              carbohydrates: 45.0,
              fat: 12.0,
              dataSource: 'ai_estimated',
            },
            {
              name: 'Greek Yogurt',
              calories: 130,
              protein: 15.0,
              carbohydrates: 6.0,
              fat: 4.0,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T09:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.items).toHaveLength(3);

      // Read back
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-01T00:00:00.000Z&end=2024-03-31T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body).toHaveLength(1);

      const items = getResponse.body[0].items;
      expect(items).toHaveLength(3);

      const banana = items.find((i: any) => i.name === 'Banana');
      const granola = items.find((i: any) => i.name === 'Homemade Granola');
      const yogurt = items.find((i: any) => i.name === 'Greek Yogurt');

      expect(banana.dataSource).toBe('usda_verified');
      expect(granola.dataSource).toBe('ai_estimated');
      expect(yogurt.dataSource).toBe('usda_verified');
    });
  });

  describe('Scenario 6: Update meal with invalid nutritional bounds → verify rejection', () => {
    it('should reject update with negative calorie values', async () => {
      // Create a valid meal first
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Rice',
              calories: 200,
              protein: 4.0,
              carbohydrates: 45.0,
              fat: 1.0,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // Try to update with negative calories
      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Rice',
              calories: -10,
              protein: 4.0,
              carbohydrates: 45.0,
              fat: 1.0,
              dataSource: 'usda_verified',
            },
          ],
        });

      expect(updateResponse.status).toBe(400);
      expect(updateResponse.body.error.code).toBe('VALIDATION_ERROR');
      expect(updateResponse.body.error.message).toContain('calories');
    });

    it('should reject update with values exceeding 99999', async () => {
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Bread',
              calories: 150,
              protein: 5.0,
              carbohydrates: 30.0,
              fat: 2.0,
              dataSource: 'ai_estimated',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // Try to update with protein > 99999
      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Bread',
              calories: 150,
              protein: 100000,
              carbohydrates: 30.0,
              fat: 2.0,
              dataSource: 'ai_estimated',
            },
          ],
        });

      expect(updateResponse.status).toBe(400);
      expect(updateResponse.body.error.code).toBe('VALIDATION_ERROR');
      expect(updateResponse.body.error.message).toContain('protein');
    });

    it('should reject update with negative fat value', async () => {
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Eggs',
              calories: 155,
              protein: 13.0,
              carbohydrates: 1.1,
              fat: 11.0,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Eggs',
              calories: 155,
              protein: 13.0,
              carbohydrates: 1.1,
              fat: -5.0,
              dataSource: 'usda_verified',
            },
          ],
        });

      expect(updateResponse.status).toBe(400);
      expect(updateResponse.body.error.code).toBe('VALIDATION_ERROR');
      expect(updateResponse.body.error.message).toContain('fat');
    });
  });

  describe('Scenario 7: Date range queries return meals in descending order', () => {
    it('should return meals ordered by timestamp descending (most recent first)', async () => {
      // Create three meals at different times
      await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [{ name: 'Breakfast', calories: 300, protein: 10, carbohydrates: 40, fat: 8, dataSource: 'ai_estimated' }],
          timestamp: '2024-03-15T07:00:00.000Z',
        });

      await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [{ name: 'Lunch', calories: 500, protein: 25, carbohydrates: 60, fat: 15, dataSource: 'usda_verified' }],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [{ name: 'Dinner', calories: 600, protein: 35, carbohydrates: 50, fat: 20, dataSource: 'ai_estimated' }],
          timestamp: '2024-03-15T19:00:00.000Z',
        });

      // Query all meals for the day
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-15T00:00:00.000Z&end=2024-03-15T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.status).toBe(200);
      expect(getResponse.body).toHaveLength(3);

      // Verify descending order (most recent first)
      expect(getResponse.body[0].items[0].name).toBe('Dinner');
      expect(getResponse.body[1].items[0].name).toBe('Lunch');
      expect(getResponse.body[2].items[0].name).toBe('Breakfast');

      // Also verify timestamps are in descending order
      const timestamps = getResponse.body.map((m: any) => new Date(m.timestamp).getTime());
      for (let i = 0; i < timestamps.length - 1; i++) {
        expect(timestamps[i]).toBeGreaterThan(timestamps[i + 1]);
      }
    });
  });

  describe('Data integrity: data_source field persistence and retrieval', () => {
    it('should persist data_source as usda_verified and retrieve it correctly', async () => {
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Chicken Breast',
              calories: 165,
              protein: 31.0,
              carbohydrates: 0.0,
              fat: 3.6,
              dataSource: 'usda_verified',
            },
          ],
          timestamp: '2024-03-15T12:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.items[0].dataSource).toBe('usda_verified');

      // Retrieve and verify
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-15T00:00:00.000Z&end=2024-03-15T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.body[0].items[0].dataSource).toBe('usda_verified');
    });

    it('should persist data_source as ai_estimated and retrieve it correctly', async () => {
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            {
              name: 'Mystery Casserole',
              calories: 350,
              protein: 15.0,
              carbohydrates: 40.0,
              fat: 14.0,
              dataSource: 'ai_estimated',
            },
          ],
          timestamp: '2024-03-15T18:00:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      expect(createResponse.body.items[0].dataSource).toBe('ai_estimated');

      // Retrieve and verify
      const getResponse = await request(app)
        .get('/api/meals?start=2024-03-15T00:00:00.000Z&end=2024-03-15T23:59:59.999Z')
        .set('Authorization', `Bearer ${SESSION_A}`);

      expect(getResponse.body[0].items[0].dataSource).toBe('ai_estimated');
    });

    it('should maintain data_source field after full update cycle', async () => {
      // Create
      const createResponse = await request(app)
        .post('/api/meals')
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            { name: 'Oatmeal', calories: 150, protein: 5.0, carbohydrates: 27.0, fat: 3.0, dataSource: 'usda_verified' },
            { name: 'Berries', calories: 60, protein: 1.0, carbohydrates: 14.0, fat: 0.5, dataSource: 'ai_estimated' },
          ],
          timestamp: '2024-03-15T07:30:00.000Z',
        });

      expect(createResponse.status).toBe(201);
      const mealId = createResponse.body.id;

      // Update - modify only nutritional values, keep data_source unchanged
      const updateResponse = await request(app)
        .put(`/api/meals/${mealId}`)
        .set('Authorization', `Bearer ${SESSION_A}`)
        .send({
          items: [
            { name: 'Oatmeal', calories: 160, protein: 5.5, carbohydrates: 28.0, fat: 3.2, dataSource: 'usda_verified' },
            { name: 'Berries', calories: 65, protein: 1.2, carbohydrates: 15.0, fat: 0.6, dataSource: 'ai_estimated' },
          ],
        });

      expect(updateResponse.status).toBe(200);

      // Verify data_source preserved after update
      const oatmeal = updateResponse.body.items.find((i: any) => i.name === 'Oatmeal');
      const berries = updateResponse.body.items.find((i: any) => i.name === 'Berries');
      expect(oatmeal.dataSource).toBe('usda_verified');
      expect(berries.dataSource).toBe('ai_estimated');
    });
  });
});
