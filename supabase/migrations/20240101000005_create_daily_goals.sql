-- Migration: 005_create_daily_goals
-- Description: Create daily_goals table with unique user constraint
-- Requirements: 4.2 (goal configuration), 4.5 (goal validation)

CREATE TABLE daily_goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    calories INTEGER NOT NULL CONSTRAINT chk_daily_goals_calories CHECK (calories >= 1 AND calories <= 10000),
    protein DECIMAL(5,1) NOT NULL CONSTRAINT chk_daily_goals_protein CHECK (protein >= 0 AND protein <= 1000),
    carbohydrates DECIMAL(5,1) NOT NULL CONSTRAINT chk_daily_goals_carbohydrates CHECK (carbohydrates >= 0 AND carbohydrates <= 2000),
    fat DECIMAL(5,1) NOT NULL CONSTRAINT chk_daily_goals_fat CHECK (fat >= 0 AND fat <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_daily_goals_user UNIQUE (user_id)
);
