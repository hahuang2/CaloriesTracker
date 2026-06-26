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

/**
 * Sets up mocks for both session auth AND daily_goals table queries.
 */
function mockAuthAndGoals(goalHandler: (table: string) => any) {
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
    if (table === 'daily_goals') {
      return goalHandler(table);
    }
    return {};
  });
}

describe('GET /api/goals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return 401 when no session token is provided', async () => {
    mockFromFn.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
        }),
      }),
    }));

    const response = await request(app).get('/api/goals');
    expect(response.status).toBe(401);
  });

  it('should return goal: null when user has no goal set', async () => {
    mockAuthAndGoals(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({
            data: null,
            error: { code: 'PGRST116' },
          } as never),
        }),
      }),
    }));

    const response = await request(app)
      .get('/api/goals')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ goal: null });
  });

  it('should return the user goal when one exists', async () => {
    const goalData = {
      id: 'goal-uuid',
      user_id: 'user-uuid-123',
      calories: 2000,
      protein: 150,
      carbohydrates: 250,
      fat: 70,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    };

    mockAuthAndGoals(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: goalData, error: null } as never),
        }),
      }),
    }));

    const response = await request(app)
      .get('/api/goals')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(200);
    expect(response.body.goal).toEqual(goalData);
  });

  it('should return 503 on database error', async () => {
    mockAuthAndGoals(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({
            data: null,
            error: { code: 'UNKNOWN', message: 'DB error' },
          } as never),
        }),
      }),
    }));

    const response = await request(app)
      .get('/api/goals')
      .set('Authorization', 'Bearer session-uuid');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
  });
});

describe('PUT /api/goals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return 401 when no session token is provided', async () => {
    mockFromFn.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } } as never),
        }),
      }),
    }));

    const response = await request(app)
      .put('/api/goals')
      .send({ calories: 2000, protein: 150, carbohydrates: 250, fat: 70 });

    expect(response.status).toBe(401);
  });

  describe('Validation', () => {
    beforeEach(() => {
      mockAuthenticatedSession();
    });

    it('should return VALIDATION_ERROR when calories is missing', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('calories');
    });

    it('should return VALIDATION_ERROR when calories is below 1', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 0, protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('calories');
    });

    it('should return VALIDATION_ERROR when calories exceeds 10000', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 10001, protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('calories');
    });

    it('should return VALIDATION_ERROR when calories is not an integer', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000.5, protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('calories');
    });

    it('should return VALIDATION_ERROR when protein is negative', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: -1, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('protein');
    });

    it('should return VALIDATION_ERROR when protein exceeds 1000', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: 1001, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('protein');
    });

    it('should return VALIDATION_ERROR when carbohydrates exceeds 2000', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: 150, carbohydrates: 2001, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('carbohydrates');
    });

    it('should return VALIDATION_ERROR when fat exceeds 1000', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: 150, carbohydrates: 250, fat: 1001 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('fat');
    });

    it('should return VALIDATION_ERROR when calories is a string', async () => {
      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 'abc', protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.field).toBe('calories');
    });

    it('should accept valid boundary values (minimum)', async () => {
      const goalData = {
        id: 'goal-uuid',
        user_id: 'user-uuid-123',
        calories: 1,
        protein: 0,
        carbohydrates: 0,
        fat: 0,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      };

      mockAuthAndGoals(() => ({
        upsert: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: goalData, error: null } as never),
          }),
        }),
      }));

      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 1, protein: 0, carbohydrates: 0, fat: 0 });

      expect(response.status).toBe(200);
      expect(response.body.goal).toEqual(goalData);
    });

    it('should accept valid boundary values (maximum)', async () => {
      const goalData = {
        id: 'goal-uuid',
        user_id: 'user-uuid-123',
        calories: 10000,
        protein: 1000,
        carbohydrates: 2000,
        fat: 1000,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      };

      mockAuthAndGoals(() => ({
        upsert: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: goalData, error: null } as never),
          }),
        }),
      }));

      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 10000, protein: 1000, carbohydrates: 2000, fat: 1000 });

      expect(response.status).toBe(200);
      expect(response.body.goal).toEqual(goalData);
    });
  });

  describe('Upsert behavior', () => {
    it('should create a new goal via upsert', async () => {
      const goalData = {
        id: 'goal-uuid',
        user_id: 'user-uuid-123',
        calories: 2000,
        protein: 150,
        carbohydrates: 250,
        fat: 70,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-15T00:00:00Z',
      };

      mockAuthAndGoals(() => ({
        upsert: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: goalData, error: null } as never),
          }),
        }),
      }));

      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(200);
      expect(response.body.goal).toEqual(goalData);
    });

    it('should update an existing goal via upsert', async () => {
      const updatedGoalData = {
        id: 'goal-uuid',
        user_id: 'user-uuid-123',
        calories: 2500,
        protein: 180,
        carbohydrates: 300,
        fat: 80,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-20T00:00:00Z',
      };

      mockAuthAndGoals(() => ({
        upsert: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({ data: updatedGoalData, error: null } as never),
          }),
        }),
      }));

      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2500, protein: 180, carbohydrates: 300, fat: 80 });

      expect(response.status).toBe(200);
      expect(response.body.goal).toEqual(updatedGoalData);
    });

    it('should return 503 on database error during upsert', async () => {
      mockAuthAndGoals(() => ({
        upsert: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            single: jest.fn().mockResolvedValue({
              data: null,
              error: { code: 'UNKNOWN', message: 'DB error' },
            } as never),
          }),
        }),
      }));

      const response = await request(app)
        .put('/api/goals')
        .set('Authorization', 'Bearer session-uuid')
        .send({ calories: 2000, protein: 150, carbohydrates: 250, fat: 70 });

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('DATABASE_ERROR');
    });
  });
});
