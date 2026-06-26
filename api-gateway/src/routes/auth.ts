import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { supabase } from '../supabaseClient';
import { AppError } from '../middleware/errorHandler';

const router = Router();

const BCRYPT_COST_FACTOR = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MINUTES = 15;
const SESSION_DURATION_HOURS = 24;

/**
 * Validates email format using a standard regex pattern.
 */
function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

/**
 * Validates password strength (minimum 8 characters).
 */
function isValidPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 8;
}

/**
 * POST /register
 * Creates a new user account.
 */
router.post('/register', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body;

    // Validate email presence and format
    if (!email || typeof email !== 'string' || !isValidEmail(email.trim())) {
      const error: AppError = new Error('Invalid email format');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'email';
      throw error;
    }

    // Validate password presence and strength
    if (!password || !isValidPassword(password)) {
      const error: AppError = new Error('Password must be at least 8 characters');
      error.statusCode = 400;
      error.code = 'VALIDATION_ERROR';
      error.field = 'password';
      throw error;
    }

    // Hash password with bcrypt cost factor 12
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST_FACTOR);

    // Insert user into Supabase users table
    const { error: dbError } = await supabase
      .from('users')
      .insert({ email: email.trim().toLowerCase(), password_hash: passwordHash });

    if (dbError) {
      // Handle duplicate email (unique constraint violation)
      if (dbError.code === '23505') {
        const error: AppError = new Error('Email already in use');
        error.statusCode = 409;
        error.code = 'VALIDATION_ERROR';
        throw error;
      }

      // Other database errors
      const error: AppError = new Error('Registration failed');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    res.status(201).json({ message: 'Registration successful' });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /login
 * Authenticates a user and creates a session.
 */
router.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body;

    // Validate email and password presence
    if (!email || typeof email !== 'string' || !email.trim()) {
      const error: AppError = new Error('Invalid email or password');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    if (!password || typeof password !== 'string' || !password) {
      const error: AppError = new Error('Invalid email or password');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Query user by email
    const { data: user, error: queryError } = await supabase
      .from('users')
      .select('id, email, password_hash, failed_login_attempts, locked_until')
      .eq('email', normalizedEmail)
      .single();

    if (queryError || !user) {
      // User not found - return generic error (no leakage)
      const error: AppError = new Error('Invalid email or password');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    // Check if account is locked
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const error: AppError = new Error('Account temporarily locked. Try again later.');
      error.statusCode = 423;
      error.code = 'ACCOUNT_LOCKED';
      throw error;
    }

    // Verify password
    const passwordValid = await bcrypt.compare(password, user.password_hash);

    if (!passwordValid) {
      // Increment failed login attempts
      const newAttempts = (user.failed_login_attempts || 0) + 1;
      const updateData: { failed_login_attempts: number; locked_until?: string } = {
        failed_login_attempts: newAttempts,
      };

      // Lock account after 5 consecutive failures
      if (newAttempts >= MAX_FAILED_ATTEMPTS) {
        const lockUntil = new Date(Date.now() + LOCK_DURATION_MINUTES * 60 * 1000);
        updateData.locked_until = lockUntil.toISOString();
      }

      await supabase
        .from('users')
        .update(updateData)
        .eq('id', user.id);

      // Return generic error (no leakage)
      const error: AppError = new Error('Invalid email or password');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    // Password valid - reset failed attempts and clear lock
    await supabase
      .from('users')
      .update({ failed_login_attempts: 0, locked_until: null })
      .eq('id', user.id);

    // Create session with 24-hour expiry
    const expiresAt = new Date(Date.now() + SESSION_DURATION_HOURS * 60 * 60 * 1000);
    const now = new Date();

    const { data: session, error: sessionError } = await supabase
      .from('sessions')
      .insert({
        user_id: user.id,
        expires_at: expiresAt.toISOString(),
        last_activity: now.toISOString(),
      })
      .select('id')
      .single();

    if (sessionError || !session) {
      const error: AppError = new Error('Login failed');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    res.status(200).json({ token: session.id, userId: user.id });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /logout
 * Invalidates the current session by deleting it from the sessions table.
 * Works even if the session is about to expire (doesn't reject expired sessions).
 */
router.post('/logout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Extract session token from Authorization header or cookie
    let token: string | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    } else if (req.cookies && req.cookies.session) {
      token = req.cookies.session;
    }

    if (!token) {
      const error: AppError = new Error('Authentication required');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    // Verify the session exists (but don't reject if expired — allow logout regardless)
    const { data: session, error: queryError } = await supabase
      .from('sessions')
      .select('id')
      .eq('id', token)
      .single();

    if (queryError || !session) {
      const error: AppError = new Error('Invalid or expired session');
      error.statusCode = 401;
      error.code = 'UNAUTHORIZED';
      throw error;
    }

    // Delete the session from the sessions table
    const { error: deleteError } = await supabase
      .from('sessions')
      .delete()
      .eq('id', token);

    if (deleteError) {
      const error: AppError = new Error('Logout failed');
      error.statusCode = 503;
      error.code = 'DATABASE_ERROR';
      throw error;
    }

    res.status(200).json({ message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
