import { describe, it, expect, beforeEach, jest, afterEach } from '@jest/globals';
import request from 'supertest';
import app from '../src/app';
import { circuitBreaker } from '../src/routes/meals';

// Mock Supabase client
const mockFromFn = jest.fn();

jest.mock('../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

// Mock global fetch
const mockFetch = jest.fn() as jest.MockedFunction<typeof fetch>;
global.fetch = mockFetch;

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
    return {};
  });
}

function resetCircuitBreaker() {
  circuitBreaker.failureCount = 0;
  circuitBreaker.lastFailureTime = null;
  circuitBreaker.isOpen = false;
}

describe('POST /api/meals/parse', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
    mockAuthenticatedSession();
  });

  afterEach(() => {
    resetCircuitBreaker();
  });

  describe('Authentication', () => {
    it('should return 401 when no session token is provided', async () => {
      // Override the mock to not set up session
      mockFromFn.mockImplementation(() => ({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
          }),
        }),
      }));

      const response = await request(app)
        .post('/api/meals/parse')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(401);
    });
  });

  describe('Validation', () => {
    it('should return 400 when description is missing', async () => {
      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({});

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('description');
    });

    it('should return 400 when description is empty string', async () => {
      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: '' });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('description');
    });

    it('should return 400 when description exceeds 500 characters', async () => {
      const longDescription = 'a'.repeat(501);
      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: longDescription });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('description');
      expect(response.body.error.message).toContain('between 1 and 500');
    });

    it('should return 400 when description is not a string', async () => {
      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 123 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('description');
    });

    it('should accept description with exactly 1 character', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [] }),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a' });

      expect(response.status).toBe(200);
    });

    it('should accept description with exactly 500 characters', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [] }),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a'.repeat(500) });

      expect(response.status).toBe(200);
    });
  });

  describe('Forwarding to Meal Parser', () => {
    it('should forward request to Meal Parser and return parsed items', async () => {
      const parserResponse = {
        items: [
          {
            name: 'Chicken Sandwich',
            calories: 450,
            protein: 35.2,
            carbohydrates: 40.5,
            fat: 15.3,
            dataSource: 'usda_verified',
          },
        ],
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(parserResponse),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(200);
      expect(response.body).toEqual(parserResponse);
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:5000/parse',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description: 'a chicken sandwich' }),
        })
      );
    });

    it('should forward Meal Parser error responses as-is', async () => {
      const parserError = {
        error: 'no_food_items',
        message: 'No identifiable food items found in the description',
      };

      mockFetch.mockResolvedValue({
        ok: false,
        status: 400,
        json: () => Promise.resolve(parserError),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'asdfghjkl' });

      expect(response.status).toBe(400);
      expect(response.body).toEqual(parserError);
    });

    it('should return 504 when Meal Parser request times out', async () => {
      mockFetch.mockImplementation(() => {
        return new Promise((_, reject) => {
          const error = new Error('The operation was aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(504);
      expect(response.body.error.code).toBe('AI_TIMEOUT');
    });

    it('should return 502 when Meal Parser is unreachable', async () => {
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(502);
      expect(response.body.error.code).toBe('AI_SERVICE_ERROR');
    });
  });

  describe('Circuit Breaker', () => {
    it('should open circuit after 5 consecutive failures', async () => {
      mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));

      // Make 5 consecutive failing requests
      for (let i = 0; i < 5; i++) {
        await request(app)
          .post('/api/meals/parse')
          .set('Authorization', 'Bearer session-uuid')
          .send({ description: 'a chicken sandwich' });
      }

      expect(circuitBreaker.isOpen).toBe(true);
      expect(circuitBreaker.failureCount).toBe(5);
    });

    it('should short-circuit with 502 when circuit is open', async () => {
      // Open the circuit manually
      circuitBreaker.isOpen = true;
      circuitBreaker.failureCount = 5;
      circuitBreaker.lastFailureTime = Date.now();

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(502);
      expect(response.body.error.code).toBe('AI_SERVICE_ERROR');
      expect(response.body.error.message).toContain('temporarily unavailable');
      // fetch should NOT have been called
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should reset circuit after cooldown period', async () => {
      // Open the circuit with an old failure time (past cooldown)
      circuitBreaker.isOpen = true;
      circuitBreaker.failureCount = 5;
      circuitBreaker.lastFailureTime = Date.now() - 31 * 1000; // 31 seconds ago

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [] }),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(response.status).toBe(200);
      expect(circuitBreaker.isOpen).toBe(false);
      expect(circuitBreaker.failureCount).toBe(0);
    });

    it('should reset failure count on successful request', async () => {
      circuitBreaker.failureCount = 3;

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [] }),
      } as Response);

      await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(circuitBreaker.failureCount).toBe(0);
    });

    it('should count Meal Parser error responses as failures', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: 'service_unavailable', message: 'Internal error' }),
      } as Response);

      await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'a chicken sandwich' });

      expect(circuitBreaker.failureCount).toBe(1);
    });
  });

  describe('Data source field', () => {
    it('should pass through items with usda_verified dataSource', async () => {
      const parserResponse = {
        items: [
          {
            name: 'Apple',
            calories: 95,
            protein: 0.5,
            carbohydrates: 25.1,
            fat: 0.3,
            dataSource: 'usda_verified',
          },
        ],
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(parserResponse),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'an apple' });

      expect(response.status).toBe(200);
      expect(response.body.items[0].dataSource).toBe('usda_verified');
    });

    it('should pass through items with ai_estimated dataSource', async () => {
      const parserResponse = {
        items: [
          {
            name: 'Grandma special soup',
            calories: 200,
            protein: 10.0,
            carbohydrates: 20.0,
            fat: 8.0,
            dataSource: 'ai_estimated',
          },
        ],
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(parserResponse),
      } as Response);

      const response = await request(app)
        .post('/api/meals/parse')
        .set('Authorization', 'Bearer session-uuid')
        .send({ description: 'grandma special soup' });

      expect(response.status).toBe(200);
      expect(response.body.items[0].dataSource).toBe('ai_estimated');
    });
  });
});


// --- CRUD endpoint tests ---

const validFoodItems = [
  {
    name: 'Chicken Breast',
    calories: 165,
    protein: 31.0,
    carbohydrates: 0.0,
    fat: 3.6,
    dataSource: 'usda_verified',
  },
  {
    name: 'Brown Rice',
    calories: 216,
    protein: 5.0,
    carbohydrates: 44.8,
    fat: 1.8,
    dataSource: 'ai_estimated',
  },
];

/**
 * Helper that mocks session + specific table interactions for CRUD tests.
 * Returns handlers for fine-grained control over Supabase responses.
 */
function setupCrudMocks(options?: {
  mealEntryInsert?: { data: any; error: any };
  foodItemsInsert?: { data: any; error: any };
  mealEntriesSelect?: { data: any; error: any };
  foodItemsSelect?: { data: any; error: any };
  mealEntryUpdate?: { data: any; error: any };
  mealEntryDelete?: { data: any; error: any };
  foodItemsDelete?: { data: any; error: any };
}) {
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

  const defaultMealEntryInsert: any = {
    data: {
      id: 'meal-uuid-1',
      user_id: 'user-uuid-123',
      logged_at: '2024-01-15T12:00:00.000Z',
      created_at: '2024-01-15T12:00:00.000Z',
    },
    error: null,
  };

  const defaultMealEntriesSelectSingle: any = {
    data: {
      id: 'meal-uuid-1',
      user_id: 'user-uuid-123',
      logged_at: '2024-01-15T12:00:00.000Z',
      created_at: '2024-01-15T12:00:00.000Z',
      updated_at: '2024-01-15T12:00:00.000Z',
    },
    error: null,
  };

  const defaultMealEntriesSelectMany: any = {
    data: [
      {
        id: 'meal-uuid-1',
        user_id: 'user-uuid-123',
        logged_at: '2024-01-15T12:00:00.000Z',
        created_at: '2024-01-15T12:00:00.000Z',
        updated_at: '2024-01-15T12:00:00.000Z',
      },
    ],
    error: null,
  };

  const defaultFoodItemsInsert: any = {
    data: [
      {
        id: 'food-uuid-1',
        name: 'Chicken Breast',
        calories: 165,
        protein: 31.0,
        carbohydrates: 0.0,
        fat: 3.6,
        data_source: 'usda_verified',
      },
      {
        id: 'food-uuid-2',
        name: 'Brown Rice',
        calories: 216,
        protein: 5.0,
        carbohydrates: 44.8,
        fat: 1.8,
        data_source: 'ai_estimated',
      },
    ],
    error: null,
  };

  const defaultFoodItemsSelect: any = {
    data: [
      {
        id: 'food-uuid-1',
        meal_entry_id: 'meal-uuid-1',
        name: 'Chicken Breast',
        calories: 165,
        protein: 31.0,
        carbohydrates: 0.0,
        fat: 3.6,
        data_source: 'usda_verified',
      },
    ],
    error: null,
  };

  const defaultNoError: any = { data: null, error: null };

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
    if (table === 'meal_entries') {
      const mealInsertResult = (options?.mealEntryInsert ?? defaultMealEntryInsert) as never;
      const mealSelectSingleResult = (options?.mealEntriesSelect ?? defaultMealEntriesSelectSingle) as never;
      const mealSelectManyResult = (options?.mealEntriesSelect ?? defaultMealEntriesSelectMany) as never;
      const mealUpdateResult = (options?.mealEntryUpdate ?? defaultNoError) as never;
      const mealDeleteResult = (options?.mealEntryDelete ?? defaultNoError) as never;

      const chainable: any = {};

      // For insert operations
      chainable.insert = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue(mealInsertResult),
        }),
      });

      // For select operations (GET / ownership check)
      chainable.select = jest.fn().mockImplementation(() => {
        const selectChain: any = {};
        selectChain.eq = jest.fn().mockImplementation(() => {
          const eqChain: any = {};
          eqChain.single = jest.fn().mockResolvedValue(mealSelectSingleResult);
          eqChain.gte = jest.fn().mockImplementation(() => {
            const gteChain: any = {};
            gteChain.lte = jest.fn().mockImplementation(() => {
              const lteChain: any = {};
              lteChain.order = jest.fn().mockResolvedValue(mealSelectManyResult);
              return lteChain;
            });
            return gteChain;
          });
          eqChain.eq = jest.fn().mockReturnValue(eqChain);
          return eqChain;
        });
        return selectChain;
      });

      // For update operations
      chainable.update = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue(mealUpdateResult),
      });

      // For delete operations
      chainable.delete = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue(mealDeleteResult),
      });

      return chainable;
    }
    if (table === 'food_items') {
      const foodInsertResult = (options?.foodItemsInsert ?? defaultFoodItemsInsert) as never;
      const foodSelectResult = (options?.foodItemsSelect ?? defaultFoodItemsSelect) as never;
      const foodDeleteResult = (options?.foodItemsDelete ?? defaultNoError) as never;

      const chainable: any = {};

      // For insert operations
      chainable.insert = jest.fn().mockReturnValue({
        select: jest.fn().mockResolvedValue(foodInsertResult),
      });

      // For select with .in() - GET meal food items
      chainable.select = jest.fn().mockReturnValue({
        in: jest.fn().mockResolvedValue(foodSelectResult),
      });

      // For delete operations
      chainable.delete = jest.fn().mockReturnValue({
        eq: jest.fn().mockResolvedValue(foodDeleteResult),
      });

      return chainable;
    }
    return {};
  });
}

describe('POST /api/meals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
  });

  it('should return 201 and save a meal entry with food items', async () => {
    setupCrudMocks();

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({
        items: validFoodItems,
        timestamp: '2024-01-15T12:00:00.000Z',
      });

    expect(response.status).toBe(201);
    expect(response.body.id).toBe('meal-uuid-1');
    expect(response.body.userId).toBe('user-uuid-123');
    expect(response.body.items).toHaveLength(2);
    expect(response.body.items[0].dataSource).toBe('usda_verified');
    expect(response.body.items[1].dataSource).toBe('ai_estimated');
    expect(response.body.timestamp).toBe('2024-01-15T12:00:00.000Z');
    expect(response.body.createdAt).toBeDefined();
  });

  it('should return 400 when timestamp is missing', async () => {
    setupCrudMocks();

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: validFoodItems });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('timestamp');
  });

  it('should return 400 when timestamp is invalid', async () => {
    setupCrudMocks();

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: validFoodItems, timestamp: 'not-a-date' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('timestamp');
  });

  it('should return 400 when items is empty array', async () => {
    setupCrudMocks();

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: [], timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('items');
  });

  it('should return 400 when items exceeds 50', async () => {
    setupCrudMocks();

    const tooManyItems = Array.from({ length: 51 }, (_, i) => ({
      name: `Item ${i}`,
      calories: 100,
      protein: 10,
      carbohydrates: 10,
      fat: 5,
      dataSource: 'ai_estimated',
    }));

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: tooManyItems, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('between 1 and 50');
  });

  it('should return 400 when food item has negative calories', async () => {
    setupCrudMocks();

    const items = [{ name: 'Bad Item', calories: -1, protein: 10, carbohydrates: 10, fat: 5, dataSource: 'ai_estimated' }];

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('calories');
  });

  it('should return 400 when food item exceeds 99999 for any nutritional value', async () => {
    setupCrudMocks();

    const items = [{ name: 'Too Much', calories: 100000, protein: 10, carbohydrates: 10, fat: 5, dataSource: 'ai_estimated' }];

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('calories');
  });

  it('should return 400 when dataSource is invalid', async () => {
    setupCrudMocks();

    const items = [{ name: 'Item', calories: 100, protein: 10, carbohydrates: 10, fat: 5, dataSource: 'invalid_source' }];

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('dataSource');
  });

  it('should return 503 when database insert fails', async () => {
    setupCrudMocks({
      mealEntryInsert: { data: null, error: { message: 'DB error' } },
    });

    const response = await request(app)
      .post('/api/meals')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: validFoodItems, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
  });

  it('should return 401 when not authenticated', async () => {
    mockFromFn.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
        }),
      }),
    }));

    const response = await request(app)
      .post('/api/meals')
      .send({ items: validFoodItems, timestamp: '2024-01-15T12:00:00.000Z' });

    expect(response.status).toBe(401);
  });
});

describe('GET /api/meals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
  });

  it('should return meals for a valid date range', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?start=2024-01-01&end=2024-01-31')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
    expect(response.body[0].id).toBe('meal-uuid-1');
    expect(response.body[0].items[0].dataSource).toBe('usda_verified');
  });

  it('should return empty array when no meals found', async () => {
    setupCrudMocks({
      mealEntriesSelect: { data: [], error: null },
    });

    const response = await request(app)
      .get('/api/meals?start=2024-01-01&end=2024-01-31')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it('should return 400 when start param is missing', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?end=2024-01-31')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('start');
  });

  it('should return 400 when end param is missing', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?start=2024-01-01')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('end');
  });

  it('should return 400 when end date is before start date', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?start=2024-01-31&end=2024-01-01')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('greater than or equal');
  });

  it('should return 400 when date range exceeds 365 days', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?start=2023-01-01&end=2024-01-02')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toContain('365 days');
  });

  it('should return 400 when start date is invalid', async () => {
    setupCrudMocks();

    const response = await request(app)
      .get('/api/meals?start=not-a-date&end=2024-01-31')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('start');
  });
});

describe('PUT /api/meals/:id', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
  });

  it('should update a meal entry and return the updated meal', async () => {
    setupCrudMocks();

    const updatedItems = [
      { name: 'Grilled Salmon', calories: 250, protein: 30.0, carbohydrates: 0.0, fat: 14.0, dataSource: 'usda_verified' },
    ];

    const response = await request(app)
      .put('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: updatedItems, timestamp: '2024-01-15T18:00:00.000Z' });

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('meal-uuid-1');
    expect(response.body.items).toBeDefined();
  });

  it('should return 404 when meal does not exist', async () => {
    setupCrudMocks({
      mealEntriesSelect: { data: null, error: { code: 'PGRST116' } },
    });

    const response = await request(app)
      .put('/api/meals/nonexistent-id')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: validFoodItems });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('should return 403 when meal belongs to another user', async () => {
    setupCrudMocks({
      mealEntriesSelect: {
        data: { id: 'meal-uuid-1', user_id: 'other-user-id' },
        error: null,
      },
    });

    const response = await request(app)
      .put('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: validFoodItems });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('should return 400 when food item has invalid nutritional bounds', async () => {
    setupCrudMocks();

    const invalidItems = [
      { name: 'Bad Item', calories: -5, protein: 10, carbohydrates: 10, fat: 5, dataSource: 'ai_estimated' },
    ];

    const response = await request(app)
      .put('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid')
      .send({ items: invalidItems });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('DELETE /api/meals/:id', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCircuitBreaker();
  });

  it('should delete a meal entry and return 204', async () => {
    setupCrudMocks();

    const response = await request(app)
      .delete('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(204);
  });

  it('should return 404 when meal does not exist', async () => {
    setupCrudMocks({
      mealEntriesSelect: { data: null, error: { code: 'PGRST116' } },
    });

    const response = await request(app)
      .delete('/api/meals/nonexistent-id')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('should return 403 when meal belongs to another user', async () => {
    setupCrudMocks({
      mealEntriesSelect: {
        data: { id: 'meal-uuid-1', user_id: 'other-user-id' },
        error: null,
      },
    });

    const response = await request(app)
      .delete('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('should return 503 when database delete fails', async () => {
    setupCrudMocks({
      mealEntryDelete: { data: null, error: { message: 'DB error' } },
    });

    const response = await request(app)
      .delete('/api/meals/meal-uuid-1')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
  });
});
