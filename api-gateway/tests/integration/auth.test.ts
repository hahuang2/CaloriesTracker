import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../src/app';

/**
 * Integration tests for the full authentication flow.
 * Tests end-to-end scenarios with mocked Supabase to simulate database state transitions.
 *
 * Validates: Requirements 6.1–6.8
 */

// Mock Supabase client - simulates database state transitions
const mockFromFn = jest.fn();

jest.mock('../../src/supabaseClient', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFromFn(...args),
  },
}));

// Mock bcrypt for speed, but keep behavior realistic
const mockBcryptHash = jest.fn();
const mockBcryptCompare = jest.fn();

jest.mock('bcrypt', () => ({
  hash: (...args: unknown[]) => mockBcryptHash(...args),
  compare: (...args: unknown[]) => mockBcryptCompare(...args),
}));

/**
 * In-memory database state to simulate Supabase across multiple requests.
 * This allows testing state transitions across the full auth flow.
 */
interface MockUser {
  id: string;
  email: string;
  password_hash: string;
  failed_login_attempts: number;
  locked_until: string | null;
}

interface MockSession {
  id: string;
  user_id: string;
  created_at: string;
  last_activity: string;
  expires_at: string;
}

let mockUsers: MockUser[];
let mockSessions: MockSession[];

function createMockSupabase() {
  mockFromFn.mockImplementation((...args: unknown[]) => {
    const table = args[0] as string;
    if (table === 'users') {
      return createUsersTable();
    }
    if (table === 'sessions') {
      return createSessionsTable();
    }
    return {};
  });
}

function createUsersTable() {
  return {
    insert: (data: Partial<MockUser>) => {
      // Check duplicate email
      const existing = mockUsers.find((u) => u.email === data.email);
      if (existing) {
        return Promise.resolve({
          data: null,
          error: { code: '23505', message: 'duplicate key value violates unique constraint' },
        });
      }
      const newUser: MockUser = {
        id: `user-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        email: data.email!,
        password_hash: data.password_hash!,
        failed_login_attempts: 0,
        locked_until: null,
      };
      mockUsers.push(newUser);
      return Promise.resolve({ data: newUser, error: null });
    },
    select: (fields: string) => ({
      eq: (field: string, value: string) => ({
        single: () => {
          let user: MockUser | undefined;
          if (field === 'email') {
            user = mockUsers.find((u) => u.email === value);
          } else if (field === 'id') {
            user = mockUsers.find((u) => u.id === value);
          }
          if (!user) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST116', message: 'not found' },
            });
          }
          // Return only id and email for session middleware lookups
          if (fields === 'id, email') {
            return Promise.resolve({
              data: { id: user.id, email: user.email },
              error: null,
            });
          }
          return Promise.resolve({ data: { ...user }, error: null });
        },
      }),
    }),
    update: (data: Partial<MockUser>) => ({
      eq: (field: string, value: string) => {
        const user = mockUsers.find((u) => u[field as keyof MockUser] === value);
        if (user) {
          Object.assign(user, data);
        }
        return Promise.resolve({ data: null, error: null });
      },
    }),
  };
}

function createSessionsTable() {
  return {
    insert: (data: Partial<MockSession>) => ({
      select: (_fields: string) => ({
        single: () => {
          const newSession: MockSession = {
            id: `session-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            user_id: data.user_id || '',
            created_at: new Date().toISOString(),
            last_activity: data.last_activity || new Date().toISOString(),
            expires_at: data.expires_at || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          };
          mockSessions.push(newSession);
          return Promise.resolve({ data: { id: newSession.id }, error: null });
        },
      }),
    }),
    select: (fields: string) => ({
      eq: (field: string, value: string) => ({
        single: () => {
          const session = mockSessions.find(
            (s) => s[field as keyof MockSession] === value
          );
          if (!session) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST116', message: 'not found' },
            });
          }
          return Promise.resolve({ data: { ...session }, error: null });
        },
      }),
    }),
    update: (data: Partial<MockSession>) => ({
      eq: (field: string, value: string) => {
        const session = mockSessions.find(
          (s) => s[field as keyof MockSession] === value
        );
        if (session) {
          Object.assign(session, data);
        }
        return Promise.resolve({ data: null, error: null });
      },
    }),
    delete: () => ({
      eq: (field: string, value: string) => {
        const idx = mockSessions.findIndex(
          (s) => s[field as keyof MockSession] === value
        );
        if (idx !== -1) {
          mockSessions.splice(idx, 1);
        }
        return Promise.resolve({ data: null, error: null });
      },
    }),
  };
}

describe('Integration: Auth Flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUsers = [];
    mockSessions = [];
    mockBcryptHash.mockImplementation(() => Promise.resolve('$2b$12$hashed_password_value'));
    mockBcryptCompare.mockImplementation(() => Promise.resolve(true));
    createMockSupabase();
  });

  describe('Scenario 1: Register → Login → Access Protected Route → Logout → Access Protected Route (401)', () => {
    it('should complete full auth lifecycle', async () => {
      // Step 1: Register a new user
      const registerRes = await request(app)
        .post('/api/auth/register')
        .send({ email: 'newuser@example.com', password: 'securepass123' });

      expect(registerRes.status).toBe(201);
      expect(registerRes.body.message).toBe('Registration successful');
      expect(mockUsers).toHaveLength(1);
      expect(mockUsers[0].email).toBe('newuser@example.com');

      // Step 2: Login with the registered user
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'newuser@example.com', password: 'securepass123' });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.token).toBeDefined();
      expect(loginRes.body.userId).toBe(mockUsers[0].id);

      const sessionToken = loginRes.body.token;

      // Step 3: Access a protected route with valid session
      const protectedRes = await request(app)
        .get('/api/goals')
        .set('Authorization', `Bearer ${sessionToken}`);

      // Should not be 401 - session is valid (may be 404 or 200 depending on goals data)
      expect(protectedRes.status).not.toBe(401);

      // Step 4: Logout
      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(logoutRes.status).toBe(200);
      expect(logoutRes.body.message).toBe('Logged out successfully');

      // Verify session is deleted
      expect(mockSessions.find((s) => s.id === sessionToken)).toBeUndefined();

      // Step 5: Try to access protected route after logout - should get 401
      const postLogoutRes = await request(app)
        .get('/api/goals')
        .set('Authorization', `Bearer ${sessionToken}`);

      expect(postLogoutRes.status).toBe(401);
      expect(postLogoutRes.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('Scenario 2: Account Lockout and Unlock After 15 Minutes', () => {
    it('should lock account after 5 failed attempts and unlock after 15 minutes', async () => {
      // Set up a user in the mock database
      mockUsers.push({
        id: 'user-lockout-test',
        email: 'lockout@example.com',
        password_hash: '$2b$12$existing_hash',
        failed_login_attempts: 0,
        locked_until: null,
      });

      // Make bcrypt compare fail to simulate wrong password
      mockBcryptCompare.mockImplementation(() => Promise.resolve(false));

      // Attempts 1-4: should get 401 each time
      for (let i = 1; i <= 4; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ email: 'lockout@example.com', password: 'wrongpassword' });

        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHORIZED');
        expect(mockUsers[0].failed_login_attempts).toBe(i);
      }

      // Attempt 5: should lock the account
      const lockRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'lockout@example.com', password: 'wrongpassword' });

      expect(lockRes.status).toBe(401);
      expect(mockUsers[0].failed_login_attempts).toBe(5);
      expect(mockUsers[0].locked_until).not.toBeNull();

      // Attempt 6: should get 423 (account locked)
      const lockedRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'lockout@example.com', password: 'wrongpassword' });

      expect(lockedRes.status).toBe(423);
      expect(lockedRes.body.error.code).toBe('ACCOUNT_LOCKED');

      // Simulate 15 minutes passing by setting locked_until to the past
      mockUsers[0].locked_until = new Date(Date.now() - 1000).toISOString();

      // Now login should work again (bcrypt returns true for correct password)
      mockBcryptCompare.mockImplementation(() => Promise.resolve(true));

      const unlockRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'lockout@example.com', password: 'correctpassword' });

      expect(unlockRes.status).toBe(200);
      expect(unlockRes.body.token).toBeDefined();
      // Failed attempts should be reset
      expect(mockUsers[0].failed_login_attempts).toBe(0);
      expect(mockUsers[0].locked_until).toBeNull();
    });
  });

  describe('Scenario 3: Session Inactivity Timeout', () => {
    it('should expire session after 30+ minutes of inactivity', async () => {
      // Set up user and session
      mockUsers.push({
        id: 'user-inactivity-test',
        email: 'inactive@example.com',
        password_hash: '$2b$12$hash',
        failed_login_attempts: 0,
        locked_until: null,
      });

      // Create a session that was last active 31 minutes ago
      const thirtyOneMinutesAgo = new Date(Date.now() - 31 * 60 * 1000).toISOString();
      mockSessions.push({
        id: 'session-inactive',
        user_id: 'user-inactivity-test',
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), // 1 hour ago
        last_activity: thirtyOneMinutesAgo,
        expires_at: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(), // still within 24h
      });

      // Access a protected route with the inactive session
      const res = await request(app)
        .get('/api/goals')
        .set('Authorization', 'Bearer session-inactive');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      expect(res.body.error.message).toBe('Session expired due to inactivity');
    });

    it('should allow access when session is still within activity window', async () => {
      // Set up user and session
      mockUsers.push({
        id: 'user-active-test',
        email: 'active@example.com',
        password_hash: '$2b$12$hash',
        failed_login_attempts: 0,
        locked_until: null,
      });

      // Create a session that was last active 10 minutes ago (within 30-min window)
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      mockSessions.push({
        id: 'session-active',
        user_id: 'user-active-test',
        created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        last_activity: tenMinutesAgo,
        expires_at: new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString(),
      });

      // Access a protected route - should succeed
      const res = await request(app)
        .get('/api/goals')
        .set('Authorization', 'Bearer session-active');

      expect(res.status).not.toBe(401);
    });
  });

  describe('Scenario 4: Absolute Session Expiry (24 hours)', () => {
    it('should expire session after 24 hours regardless of activity', async () => {
      // Set up user and session
      mockUsers.push({
        id: 'user-expiry-test',
        email: 'expired@example.com',
        password_hash: '$2b$12$hash',
        failed_login_attempts: 0,
        locked_until: null,
      });

      // Create a session that was created 25 hours ago (expired)
      const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
      mockSessions.push({
        id: 'session-expired-24h',
        user_id: 'user-expiry-test',
        created_at: twentyFiveHoursAgo.toISOString(),
        last_activity: new Date(Date.now() - 5 * 60 * 1000).toISOString(), // was active 5 min ago
        expires_at: new Date(twentyFiveHoursAgo.getTime() + 24 * 60 * 60 * 1000).toISOString(), // expired 1h ago
      });

      // Access a protected route - should get 401
      const res = await request(app)
        .get('/api/goals')
        .set('Authorization', 'Bearer session-expired-24h');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      expect(res.body.error.message).toBe('Session expired');
    });
  });

  describe('Scenario 5: No Information Leakage on Login Failures', () => {
    it('should return identical error response for wrong email and wrong password', async () => {
      // Set up a real user
      mockUsers.push({
        id: 'user-leakage-test',
        email: 'real@example.com',
        password_hash: '$2b$12$real_hash',
        failed_login_attempts: 0,
        locked_until: null,
      });

      // Wrong email (user doesn't exist)
      const wrongEmailRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'nonexistent@example.com', password: 'somepassword' });

      // Wrong password (user exists but password is wrong)
      mockBcryptCompare.mockImplementation(() => Promise.resolve(false));
      const wrongPasswordRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'real@example.com', password: 'wrongpassword' });

      // Both should return identical status and body structure
      expect(wrongEmailRes.status).toBe(401);
      expect(wrongPasswordRes.status).toBe(401);
      expect(wrongEmailRes.body).toEqual(wrongPasswordRes.body);
      expect(wrongEmailRes.body.error.code).toBe('UNAUTHORIZED');
      expect(wrongEmailRes.body.error.message).toBe('Invalid email or password');
    });
  });

  describe('Scenario 6: Register with Duplicate Email', () => {
    it('should return proper error when registering with existing email', async () => {
      // Register first user
      const firstRes = await request(app)
        .post('/api/auth/register')
        .send({ email: 'duplicate@example.com', password: 'password123' });

      expect(firstRes.status).toBe(201);

      // Try to register with same email
      const duplicateRes = await request(app)
        .post('/api/auth/register')
        .send({ email: 'duplicate@example.com', password: 'differentpass123' });

      expect(duplicateRes.status).toBe(409);
      expect(duplicateRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(duplicateRes.body.error.message).toBe('Email already in use');
    });

    it('should detect duplicate email regardless of case', async () => {
      // Register first user
      await request(app)
        .post('/api/auth/register')
        .send({ email: 'CaseSensitive@Example.COM', password: 'password123' });

      // Try to register with same email different case
      const duplicateRes = await request(app)
        .post('/api/auth/register')
        .send({ email: 'casesensitive@example.com', password: 'differentpass123' });

      expect(duplicateRes.status).toBe(409);
      expect(duplicateRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });
});
