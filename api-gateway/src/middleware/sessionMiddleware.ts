import { Request, Response, NextFunction } from 'express';
import { supabase } from '../supabaseClient';

export interface AuthenticatedUser {
  id: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      sessionId?: string;
    }
  }
}

/**
 * Extracts the session token from the Authorization header (Bearer <token>)
 * or from the `session` cookie.
 */
function extractSessionToken(req: Request): string | null {
  // Check Authorization header first
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }

  // Fall back to session cookie
  if (req.cookies && req.cookies.session) {
    return req.cookies.session;
  }

  return null;
}

/**
 * Session middleware that validates the session token by querying the Supabase
 * sessions table. Checks that the session exists, is not expired, and has not
 * been inactive for more than 30 minutes.
 *
 * On success, attaches user info to req.user and updates last_activity.
 */
export async function sessionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractSessionToken(req);

  if (!token) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' }
    });
    return;
  }

  try {
    // Query session with joined user data
    const { data: session, error } = await supabase
      .from('sessions')
      .select('id, user_id, expires_at, last_activity')
      .eq('id', token)
      .single();

    if (error || !session) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Invalid or expired session' }
      });
      return;
    }

    const now = new Date();
    const expiresAt = new Date(session.expires_at);
    const lastActivity = new Date(session.last_activity);

    // Check if session has expired (24h absolute expiry)
    if (now > expiresAt) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Session expired' }
      });
      return;
    }

    // Check 30-minute inactivity timeout
    const inactivityMs = now.getTime() - lastActivity.getTime();
    const thirtyMinutesMs = 30 * 60 * 1000;
    if (inactivityMs > thirtyMinutesMs) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Session expired due to inactivity' }
      });
      return;
    }

    // Look up the user
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, email')
      .eq('id', session.user_id)
      .single();

    if (userError || !user) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'User not found' }
      });
      return;
    }

    // Update last_activity timestamp
    await supabase
      .from('sessions')
      .update({ last_activity: now.toISOString() })
      .eq('id', session.id);

    // Attach user info to request
    req.user = { id: user.id, email: user.email };
    req.sessionId = session.id;

    next();
  } catch (err) {
    next(err);
  }
}
