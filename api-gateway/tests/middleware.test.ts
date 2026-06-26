import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import request from 'supertest';
import express, { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import { requestLogger, sessionMiddleware, errorHandler, AppError } from '../src/middleware';

// Mock the supabase client
jest.mock('../src/supabaseClient', () => ({
  supabase: {
    from: jest.fn()
  }
}));

import { supabase } from '../src/supabaseClient';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(requestLogger);

  // Public route
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // Protected route
  app.get('/api/protected', sessionMiddleware, (req: Request, res: Response) => {
    res.json({ user: req.user });
  });

  // Error-throwing route
  app.get('/api/error', (_req: Request, _res: Response) => {
    const err = new Error('Something went wrong') as AppError;
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  });

  // Internal error route
  app.get('/api/internal-error', (_req: Request, _res: Response) => {
    throw new Error('Unexpected crash');
  });

  app.use(errorHandler);
  return app;
}

function mockSupabaseFrom(implementation: (table: string) => unknown) {
  (supabase.from as jest.Mock).mockImplementation(implementation as never);
}

describe('Request Logger Middleware', () => {
  it('should log request and continue to next handler', async () => {
    const app = createTestApp();
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('GET /health 200')
    );

    consoleSpy.mockRestore();
  });
});

describe('Session Middleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return 401 when no token is provided', async () => {
    const app = createTestApp();

    const response = await request(app).get('/api/protected');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Authentication required');
  });

  it('should return 401 when session is not found', async () => {
    const app = createTestApp();

    mockSupabaseFrom(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({ data: null, error: { message: 'Not found' } } as never)
        })
      })
    }));

    const response = await request(app)
      .get('/api/protected')
      .set('Authorization', 'Bearer invalid-token');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('should return 401 when session is expired', async () => {
    const app = createTestApp();
    const pastDate = new Date(Date.now() - 60000).toISOString();

    mockSupabaseFrom(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({
            data: {
              id: 'session-id',
              user_id: 'user-id',
              expires_at: pastDate,
              last_activity: new Date().toISOString()
            },
            error: null
          } as never)
        })
      })
    }));

    const response = await request(app)
      .get('/api/protected')
      .set('Authorization', 'Bearer expired-session');

    expect(response.status).toBe(401);
    expect(response.body.error.message).toBe('Session expired');
  });

  it('should return 401 when session is inactive for more than 30 minutes', async () => {
    const app = createTestApp();
    const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const thirtyOneMinutesAgo = new Date(Date.now() - 31 * 60 * 1000).toISOString();

    mockSupabaseFrom(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          single: jest.fn().mockResolvedValue({
            data: {
              id: 'session-id',
              user_id: 'user-id',
              expires_at: futureExpiry,
              last_activity: thirtyOneMinutesAgo
            },
            error: null
          } as never)
        })
      })
    }));

    const response = await request(app)
      .get('/api/protected')
      .set('Authorization', 'Bearer inactive-session');

    expect(response.status).toBe(401);
    expect(response.body.error.message).toBe('Session expired due to inactivity');
  });

  it('should authenticate successfully with valid session from Authorization header', async () => {
    const app = createTestApp();
    const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const recentActivity = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    let sessionCallCount = 0;
    mockSupabaseFrom((table: string) => {
      if (table === 'sessions') {
        sessionCallCount++;
        if (sessionCallCount === 1) {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: {
                    id: 'valid-session-id',
                    user_id: 'user-123',
                    expires_at: futureExpiry,
                    last_activity: recentActivity
                  },
                  error: null
                } as never)
              })
            })
          };
        } else {
          return {
            update: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ error: null } as never)
            })
          };
        }
      }
      if (table === 'users') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: 'user-123', email: 'test@example.com' },
                error: null
              } as never)
            })
          })
        };
      }
      return {};
    });

    const response = await request(app)
      .get('/api/protected')
      .set('Authorization', 'Bearer valid-session-id');

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({ id: 'user-123', email: 'test@example.com' });
  });

  it('should authenticate successfully with valid session from cookie', async () => {
    const app = createTestApp();
    const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const recentActivity = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    let sessionCallCount = 0;
    mockSupabaseFrom((table: string) => {
      if (table === 'sessions') {
        sessionCallCount++;
        if (sessionCallCount === 1) {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: {
                    id: 'cookie-session-id',
                    user_id: 'user-456',
                    expires_at: futureExpiry,
                    last_activity: recentActivity
                  },
                  error: null
                } as never)
              })
            })
          };
        } else {
          return {
            update: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ error: null } as never)
            })
          };
        }
      }
      if (table === 'users') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: { id: 'user-456', email: 'cookie@example.com' },
                error: null
              } as never)
            })
          })
        };
      }
      return {};
    });

    const response = await request(app)
      .get('/api/protected')
      .set('Cookie', 'session=cookie-session-id');

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({ id: 'user-456', email: 'cookie@example.com' });
  });
});

describe('Error Handler Middleware', () => {
  it('should return consistent error format for known errors', async () => {
    const app = createTestApp();

    const response = await request(app).get('/api/error');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Something went wrong'
      }
    });
  });

  it('should return generic message for internal errors', async () => {
    const app = createTestApp();
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const response = await request(app).get('/api/internal-error');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal server error occurred'
      }
    });

    (console.error as jest.MockedFunction<typeof console.error>).mockRestore();
  });
});
