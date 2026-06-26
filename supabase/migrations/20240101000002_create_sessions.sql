-- Migration: 002_create_sessions
-- Description: Create sessions table with indexes and constraints
-- Requirements: 6.1, 6.2, 6.6 (session management)

CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_activity TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

-- Index for looking up sessions by user
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Index for efficiently finding expired sessions
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
