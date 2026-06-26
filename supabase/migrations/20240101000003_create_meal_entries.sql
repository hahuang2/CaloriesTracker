-- Migration: 003_create_meal_entries
-- Description: Create meal_entries table with indexes
-- Requirements: 2.1, 2.2 (meal persistence)

CREATE TABLE meal_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    logged_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Composite index for efficient date-range queries per user (descending for most-recent-first)
CREATE INDEX idx_meal_entries_user_logged ON meal_entries(user_id, logged_at DESC);
