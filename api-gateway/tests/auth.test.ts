import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import app from '../src/app';

// Mock Supabase client
const mockInsertFn = jest.fn();
const mockSelectFn = jest.fn();
const mockUpdateFn = jest.fn();
const mockEqFn = jest.fn();
const mockSingleFn = jest.fn();
const mockDeleteFn = jest.fn();
const mockFromFn = jest.fn();

jest.mock('../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

// Mock bcrypt to speed up tests
jest.mock('bcrypt', () => ({
  hash: jest.fn().mockImplementation(() => Promise.resolve('$2b$12$hashedpassword')),
  compare: jest.fn().mockImplementation(() => Promise.resolve(true)),
}));

describe('POST /api/auth/register', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFromFn.mockReturnValue({ insert: mockInsertFn });
  });

  it('should register a user successfully with valid email and password', async () => {
    mockInsertFn.mockResolvedValue({ data: null, error: null } as never);

    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ message: 'Registration successful' });
    expect(mockFromFn).toHaveBeenCalledWith('users');

    const bcrypt = require('bcrypt');
    expect(bcrypt.hash).toHaveBeenCalledWith('password123', 12);
  });

  it('should return 400 for missing email', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ password: 'password123' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('email');
  });

  it('should return 400 for invalid email format', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'password123' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('email');
  });

  it('should return 400 for missing password', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'test@example.com' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('password');
  });

  it('should return 400 for password shorter than 8 characters', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'test@example.com', password: 'short' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.field).toBe('password');
    expect(response.body.error.message).toContain('at least 8 characters');
  });

  it('should return 409 with VALIDATION_ERROR for duplicate email', async () => {
    mockInsertFn.mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    } as never);

    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'existing@example.com', password: 'password123' });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.message).toBe('Email already in use');
  });

  it('should return 503 for other database errors', async () => {
    mockInsertFn.mockResolvedValue({
      data: null,
      error: { code: 'PGRST301', message: 'connection refused' },
    } as never);

    const response = await request(app)
      .post('/api/auth/register')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
  });

  it('should normalize email to lowercase', async () => {
    mockInsertFn.mockResolvedValue({ data: null, error: null } as never);

    await request(app)
      .post('/api/auth/register')
      .send({ email: 'Test@Example.COM', password: 'password123' });

    expect(mockInsertFn).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'test@example.com' })
    );
  });

  it('should trim whitespace from email', async () => {
    mockInsertFn.mockResolvedValue({ data: null, error: null } as never);

    await request(app)
      .post('/api/auth/register')
      .send({ email: '  test@example.com  ', password: 'password123' });

    expect(mockInsertFn).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'test@example.com' })
    );
  });
});

describe('POST /api/auth/login', () => {
  const mockUser = {
    id: 'user-uuid-123',
    email: 'test@example.com',
    password_hash: '$2b$12$hashedpassword',
    failed_login_attempts: 0,
    locked_until: null as string | null,
  };

  function setupUserQuery(user: any, error: unknown = null) {
    const chain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: user, error } as never),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
    };
    return chain;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValue(true);
  });

  it('should login successfully with valid credentials', async () => {
    const usersChain = setupUserQuery(mockUser);
    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    const sessionsChain = {
      insert: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: 'session-uuid-456' },
        error: null,
      } as never),
    };

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        // First call is select (query), second is update (reset attempts)
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      if (table === 'sessions') return sessionsChain;
      return { insert: mockInsertFn };
    });

    // Make the update chain work
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    // Make the users chain work for select
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    // Make sessions chain work
    sessionsChain.insert.mockReturnValue({ select: sessionsChain.select });
    sessionsChain.select.mockReturnValue({ single: sessionsChain.single });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ token: 'session-uuid-456', userId: 'user-uuid-123' });
  });

  it('should return 401 with generic error for missing email', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ password: 'password123' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Invalid email or password');
  });

  it('should return 401 with generic error for missing password', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Invalid email or password');
  });

  it('should return 401 with generic error for non-existent user', async () => {
    const usersChain = setupUserQuery(null, { code: 'PGRST116', message: 'not found' });
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') return usersChain;
      return { insert: mockInsertFn };
    });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nonexistent@example.com', password: 'password123' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Invalid email or password');
  });

  it('should return 423 for locked account', async () => {
    const lockedUser = {
      ...mockUser,
      locked_until: new Date(Date.now() + 10 * 60 * 1000).toISOString(), // locked for 10 more minutes
    };
    const usersChain = setupUserQuery(lockedUser);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') return usersChain;
      return { insert: mockInsertFn };
    });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(response.status).toBe(423);
    expect(response.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(response.body.error.message).toBe('Account temporarily locked. Try again later.');
  });

  it('should return 401 with generic error for wrong password', async () => {
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValue(false);

    const usersChain = setupUserQuery(mockUser);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      return { insert: mockInsertFn };
    });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'wrongpassword' });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Invalid email or password');
  });

  it('should increment failed_login_attempts on wrong password', async () => {
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValue(false);

    const userWith2Failures = { ...mockUser, failed_login_attempts: 2 };
    const usersChain = setupUserQuery(userWith2Failures);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      return { insert: mockInsertFn };
    });

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'wrongpassword' });

    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ failed_login_attempts: 3 })
    );
  });

  it('should lock account after 5 consecutive failures', async () => {
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValue(false);

    const userWith4Failures = { ...mockUser, failed_login_attempts: 4 };
    const usersChain = setupUserQuery(userWith4Failures);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      return { insert: mockInsertFn };
    });

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'wrongpassword' });

    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        failed_login_attempts: 5,
        locked_until: expect.any(String),
      })
    );
  });

  it('should reset failed_login_attempts on successful login', async () => {
    const userWithFailures = { ...mockUser, failed_login_attempts: 3 };
    const usersChain = setupUserQuery(userWithFailures);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    const sessionsChain = {
      insert: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: 'session-uuid-456' },
        error: null,
      } as never),
    };
    sessionsChain.insert.mockReturnValue({ select: sessionsChain.select });
    sessionsChain.select.mockReturnValue({ single: sessionsChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      if (table === 'sessions') return sessionsChain;
      return { insert: mockInsertFn };
    });

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(updateChain.update).toHaveBeenCalledWith({
      failed_login_attempts: 0,
      locked_until: null,
    });
  });

  it('should normalize email to lowercase and trim', async () => {
    const usersChain = setupUserQuery(null, { code: 'PGRST116', message: 'not found' });
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') return usersChain;
      return { insert: mockInsertFn };
    });

    await request(app)
      .post('/api/auth/login')
      .send({ email: '  Test@Example.COM  ', password: 'password123' });

    expect(usersChain.eq).toHaveBeenCalledWith('email', 'test@example.com');
  });

  it('should return 503 when session creation fails', async () => {
    const usersChain = setupUserQuery(mockUser);
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    const sessionsChain = {
      insert: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST301', message: 'connection refused' },
      } as never),
    };
    sessionsChain.insert.mockReturnValue({ select: sessionsChain.select });
    sessionsChain.select.mockReturnValue({ single: sessionsChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain.select,
          eq: usersChain.eq,
          single: usersChain.single,
          update: updateChain.update,
        };
      }
      if (table === 'sessions') return sessionsChain;
      return { insert: mockInsertFn };
    });

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'password123' });

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
  });

  it('should return same error structure for wrong email and wrong password (no info leakage)', async () => {
    // Test wrong email
    const usersChain = setupUserQuery(null, { code: 'PGRST116', message: 'not found' });
    usersChain.select.mockReturnValue({ eq: usersChain.eq });
    usersChain.eq.mockReturnValue({ single: usersChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') return usersChain;
      return { insert: mockInsertFn };
    });

    const wrongEmailResponse = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nonexistent@example.com', password: 'password123' });

    // Test wrong password
    const bcrypt = require('bcrypt');
    bcrypt.compare.mockResolvedValue(false);

    const usersChain2 = setupUserQuery(mockUser);
    usersChain2.select.mockReturnValue({ eq: usersChain2.eq });
    usersChain2.eq.mockReturnValue({ single: usersChain2.single });

    const updateChain = {
      update: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    updateChain.update.mockReturnValue({ eq: updateChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'users') {
        return {
          select: usersChain2.select,
          eq: usersChain2.eq,
          single: usersChain2.single,
          update: updateChain.update,
        };
      }
      return { insert: mockInsertFn };
    });

    const wrongPasswordResponse = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test@example.com', password: 'wrongpassword' });

    // Both should have identical error structure
    expect(wrongEmailResponse.status).toBe(wrongPasswordResponse.status);
    expect(wrongEmailResponse.body).toEqual(wrongPasswordResponse.body);
    expect(wrongEmailResponse.body.error.code).toBe('UNAUTHORIZED');
    expect(wrongEmailResponse.body.error.message).toBe('Invalid email or password');
  });
});

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should logout successfully with valid session token in Authorization header', async () => {
    const sessionToken = 'valid-session-uuid';

    // Mock session lookup (select)
    const selectChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: sessionToken },
        error: null,
      } as never),
    };
    selectChain.select.mockReturnValue({ eq: selectChain.eq });
    selectChain.eq.mockReturnValue({ single: selectChain.single });

    // Mock session delete
    const deleteChain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    deleteChain.delete.mockReturnValue({ eq: deleteChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'sessions') {
        return {
          select: selectChain.select,
          delete: deleteChain.delete,
        };
      }
      return {};
    });

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${sessionToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: 'Logged out successfully' });
    expect(deleteChain.delete).toHaveBeenCalled();
    expect(deleteChain.eq).toHaveBeenCalledWith('id', sessionToken);
  });

  it('should logout successfully with session token in cookie', async () => {
    const sessionToken = 'cookie-session-uuid';

    const selectChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: sessionToken },
        error: null,
      } as never),
    };
    selectChain.select.mockReturnValue({ eq: selectChain.eq });
    selectChain.eq.mockReturnValue({ single: selectChain.single });

    const deleteChain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    deleteChain.delete.mockReturnValue({ eq: deleteChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'sessions') {
        return {
          select: selectChain.select,
          delete: deleteChain.delete,
        };
      }
      return {};
    });

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', `session=${sessionToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: 'Logged out successfully' });
    expect(deleteChain.delete).toHaveBeenCalled();
  });

  it('should return 401 when no session token is provided', async () => {
    const response = await request(app)
      .post('/api/auth/logout');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Authentication required');
  });

  it('should return 401 for invalid/non-existent session token', async () => {
    const selectChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST116', message: 'not found' },
      } as never),
    };
    selectChain.select.mockReturnValue({ eq: selectChain.eq });
    selectChain.eq.mockReturnValue({ single: selectChain.single });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'sessions') {
        return { select: selectChain.select };
      }
      return {};
    });

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', 'Bearer invalid-token');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.message).toBe('Invalid or expired session');
  });

  it('should return 503 when session deletion fails', async () => {
    const sessionToken = 'valid-session-uuid';

    const selectChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: sessionToken },
        error: null,
      } as never),
    };
    selectChain.select.mockReturnValue({ eq: selectChain.eq });
    selectChain.eq.mockReturnValue({ single: selectChain.single });

    const deleteChain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST301', message: 'connection refused' },
      } as never),
    };
    deleteChain.delete.mockReturnValue({ eq: deleteChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'sessions') {
        return {
          select: selectChain.select,
          delete: deleteChain.delete,
        };
      }
      return {};
    });

    const response = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${sessionToken}`);

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DATABASE_ERROR');
    expect(response.body.error.message).toBe('Logout failed');
  });

  it('should delete the session from the sessions table', async () => {
    const sessionToken = 'session-to-delete';

    const selectChain = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: { id: sessionToken },
        error: null,
      } as never),
    };
    selectChain.select.mockReturnValue({ eq: selectChain.eq });
    selectChain.eq.mockReturnValue({ single: selectChain.single });

    const deleteChain = {
      delete: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({ data: null, error: null } as never),
    };
    deleteChain.delete.mockReturnValue({ eq: deleteChain.eq });

    mockFromFn.mockImplementation((table: any) => {
      if (table === 'sessions') {
        return {
          select: selectChain.select,
          delete: deleteChain.delete,
        };
      }
      return {};
    });

    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${sessionToken}`);

    expect(mockFromFn).toHaveBeenCalledWith('sessions');
    expect(deleteChain.delete).toHaveBeenCalled();
    expect(deleteChain.eq).toHaveBeenCalledWith('id', sessionToken);
  });
});
