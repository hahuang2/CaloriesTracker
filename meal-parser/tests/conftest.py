"""Shared test fixtures and configuration for the meal-parser test suite."""

import pytest


@pytest.fixture
def sample_meal_description() -> str:
    """Return a sample meal description for testing."""
    return "grilled chicken breast with steamed broccoli and brown rice"


@pytest.fixture
def sample_food_item() -> dict:
    """Return a sample parsed food item."""
    return {
        "name": "Grilled Chicken Breast",
        "calories": 165,
        "protein": 31.0,
        "carbohydrates": 0.0,
        "fat": 3.6,
        "dataSource": "ai_estimated",
    }
