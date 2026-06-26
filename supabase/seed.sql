-- Seed script: sample data for development and testing
-- Creates a test user and sample meal data

-- Test user (password: "TestPassword123!")
-- bcrypt hash generated with cost factor 12
INSERT INTO users (id, email, password_hash, created_at, updated_at)
VALUES (
    'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    'test@example.com',
    '$2b$12$LJ3m4sMKfRzG9OkVDo3k9eZCqV2FGwRJHqXwYPz1x5P1K4V6DG2Hy',
    NOW(),
    NOW()
)
ON CONFLICT (email) DO NOTHING;

-- Daily goal for test user
INSERT INTO daily_goals (id, user_id, calories, protein, carbohydrates, fat, created_at, updated_at)
VALUES (
    'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    2000,
    150.0,
    250.0,
    65.0,
    NOW(),
    NOW()
)
ON CONFLICT (user_id) DO NOTHING;

-- Sample meal entry (breakfast)
INSERT INTO meal_entries (id, user_id, logged_at, created_at, updated_at)
VALUES (
    'c2eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
    'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    NOW() - INTERVAL '2 hours',
    NOW(),
    NOW()
)
ON CONFLICT DO NOTHING;

-- Food items for the breakfast meal
INSERT INTO food_items (id, meal_entry_id, name, calories, protein, carbohydrates, fat, data_source)
VALUES
    (
        'd3eebc99-9c0b-4ef8-bb6d-6bb9bd380a44',
        'c2eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
        'Scrambled eggs (2 large)',
        182,
        12.6,
        1.6,
        13.4,
        'usda_verified'
    ),
    (
        'e4eebc99-9c0b-4ef8-bb6d-6bb9bd380a55',
        'c2eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
        'Whole wheat toast',
        128,
        4.0,
        23.6,
        2.0,
        'usda_verified'
    ),
    (
        'f5eebc99-9c0b-4ef8-bb6d-6bb9bd380a66',
        'c2eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
        'Orange juice (8oz)',
        112,
        1.7,
        25.8,
        0.5,
        'ai_estimated'
    )
ON CONFLICT DO NOTHING;

-- Sample meal entry (lunch)
INSERT INTO meal_entries (id, user_id, logged_at, created_at, updated_at)
VALUES (
    'a6eebc99-9c0b-4ef8-bb6d-6bb9bd380a77',
    'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    NOW() - INTERVAL '5 hours',
    NOW(),
    NOW()
)
ON CONFLICT DO NOTHING;

-- Food items for the lunch meal
INSERT INTO food_items (id, meal_entry_id, name, calories, protein, carbohydrates, fat, data_source)
VALUES
    (
        'b7eebc99-9c0b-4ef8-bb6d-6bb9bd380a88',
        'a6eebc99-9c0b-4ef8-bb6d-6bb9bd380a77',
        'Grilled chicken breast (6oz)',
        284,
        53.4,
        0.0,
        6.2,
        'usda_verified'
    ),
    (
        'c8eebc99-9c0b-4ef8-bb6d-6bb9bd380a99',
        'a6eebc99-9c0b-4ef8-bb6d-6bb9bd380a77',
        'Brown rice (1 cup)',
        216,
        5.0,
        44.8,
        1.8,
        'usda_verified'
    ),
    (
        'd9eebc99-9c0b-4ef8-bb6d-6bb9bd380aaa',
        'a6eebc99-9c0b-4ef8-bb6d-6bb9bd380a77',
        'Steamed broccoli (1 cup)',
        55,
        3.7,
        11.2,
        0.6,
        'ai_estimated'
    )
ON CONFLICT DO NOTHING;
