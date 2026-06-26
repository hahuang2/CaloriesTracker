"""Verify testing framework is properly configured."""

from hypothesis import given, strategies as st


def test_basic_sanity_check():
    """Verify pytest is working."""
    assert 1 + 1 == 2


def test_fixtures_available(sample_meal_description: str, sample_food_item: dict):
    """Verify conftest fixtures are loaded."""
    assert len(sample_meal_description) > 0
    assert "name" in sample_food_item
    assert "calories" in sample_food_item
    assert "dataSource" in sample_food_item


@given(n=st.integers())
def test_hypothesis_available(n: int):
    """Verify Hypothesis property-based testing is working."""
    assert isinstance(n, int)
