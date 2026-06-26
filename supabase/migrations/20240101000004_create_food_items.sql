-- Migration: 004_create_food_items
-- Description: Create food_items table with cascade delete, constraints, and indexes
-- Requirements: 2.1 (meal persistence), 7.7 (value bounds validation), 9.11 (data source storage)

CREATE TABLE food_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    meal_entry_id UUID NOT NULL REFERENCES meal_entries(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    calories INTEGER NOT NULL CONSTRAINT chk_food_items_calories CHECK (calories >= 0 AND calories <= 99999),
    protein DECIMAL(6,1) NOT NULL CONSTRAINT chk_food_items_protein CHECK (protein >= 0 AND protein <= 99999),
    carbohydrates DECIMAL(6,1) NOT NULL CONSTRAINT chk_food_items_carbohydrates CHECK (carbohydrates >= 0 AND carbohydrates <= 99999),
    fat DECIMAL(6,1) NOT NULL CONSTRAINT chk_food_items_fat CHECK (fat >= 0 AND fat <= 99999),
    data_source VARCHAR(20) NOT NULL DEFAULT 'ai_estimated' CONSTRAINT chk_food_items_data_source CHECK (data_source IN ('usda_verified', 'ai_estimated'))
);

-- Index for looking up food items by meal entry
CREATE INDEX idx_food_items_meal ON food_items(meal_entry_id);
