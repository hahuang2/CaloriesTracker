"""Integration tests for the meal parse flow with USDA enrichment.

Tests the full /parse endpoint pipeline: request → OpenAI (mocked) → USDA (mocked) → response.
Covers USDA success, timeout fallback, error fallback, empty results fallback, and mixed results.

Validates: Requirements 1.1, 1.2, 1.3, 1.4, 2.1, 9.1, 9.2, 9.3, 9.4, 9.6, 9.7, 9.9
"""

import pytest
from unittest.mock import AsyncMock, patch, MagicMock
import httpx
from httpx import AsyncClient, ASGITransport

from app.main import app
from app.models import DataSource, FoodItem
from app.usda_client import (
    reset_rate_limit_tracking,
    NUTRIENT_ID_CALORIES,
    NUTRIENT_ID_PROTEIN,
    NUTRIENT_ID_CARBS,
    NUTRIENT_ID_FAT,
)


@pytest.fixture(autouse=True)
def reset_usda_rate_limit():
    """Reset USDA rate limit tracking before each test."""
    reset_rate_limit_tracking()
    yield


@pytest.fixture
def async_client():
    """Create an async test client for the FastAPI app."""
    transport = ASGITransport(app=app)
    return AsyncClient(transport=transport, base_url="http://test")


def _make_openai_food_items(items_data: list[dict]) -> list[FoodItem]:
    """Helper to create FoodItem list as returned by OpenAI parsing (all ai_estimated)."""
    return [
        FoodItem(
            name=item["name"],
            calories=item["calories"],
            protein=item["protein"],
            carbohydrates=item["carbohydrates"],
            fat=item["fat"],
            dataSource=DataSource.AI_ESTIMATED,
        )
        for item in items_data
    ]


def _make_usda_response(foods: list[dict]) -> dict:
    """Helper to create a mock USDA API JSON response body."""
    return {"foods": foods}


def _make_usda_food_entry(
    calories: float, protein: float, carbs: float, fat: float, description: str = "Food Item"
) -> dict:
    """Helper to create a single USDA food entry with nutrient data."""
    return {
        "description": description,
        "foodNutrients": [
            {"nutrientId": NUTRIENT_ID_CALORIES, "value": calories},
            {"nutrientId": NUTRIENT_ID_PROTEIN, "value": protein},
            {"nutrientId": NUTRIENT_ID_CARBS, "value": carbs},
            {"nutrientId": NUTRIENT_ID_FAT, "value": fat},
        ],
    }


class TestFullMealParseFlowUSDASuccess:
    """Test full meal parse flow: OpenAI returns items → USDA enriches successfully."""

    @pytest.mark.asyncio
    async def test_single_item_usda_verified(self, async_client):
        """Test that a single food item is enriched with USDA data and marked usda_verified.

        Pipeline: /parse → OpenAI mock returns 1 item → USDA mock returns match → usda_verified
        """
        openai_items = _make_openai_food_items([
            {"name": "Grilled Chicken Breast", "calories": 170, "protein": 30.0, "carbohydrates": 1.0, "fat": 4.0}
        ])

        # Mock USDA response with verified nutritional data
        usda_response = MagicMock()
        usda_response.status_code = 200
        usda_response.json.return_value = _make_usda_response([
            _make_usda_food_entry(calories=165.0, protein=31.0, carbs=0.0, fat=3.6, description="Chicken, breast, grilled")
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "grilled chicken breast"})

        assert response.status_code == 200
        data = response.json()
        assert "items" in data
        assert len(data["items"]) == 1

        item = data["items"][0]
        assert item["name"] == "Grilled Chicken Breast"
        assert item["calories"] == 165
        assert item["protein"] == 31.0
        assert item["carbohydrates"] == 0.0
        assert item["fat"] == 3.6
        assert item["dataSource"] == "usda_verified"

    @pytest.mark.asyncio
    async def test_multiple_items_all_usda_verified(self, async_client):
        """Test that multiple food items are all enriched with USDA data.

        Pipeline: /parse → OpenAI returns 2 items → USDA returns matches for both → both usda_verified
        """
        openai_items = _make_openai_food_items([
            {"name": "Brown Rice", "calories": 220, "protein": 5.0, "carbohydrates": 46.0, "fat": 1.8},
            {"name": "Steamed Broccoli", "calories": 55, "protein": 3.5, "carbohydrates": 11.0, "fat": 0.6},
        ])

        # USDA returns verified data for both items
        usda_responses = [
            MagicMock(
                status_code=200,
                json=MagicMock(return_value=_make_usda_response([
                    _make_usda_food_entry(calories=216.0, protein=4.5, carbs=44.8, fat=1.6, description="Rice, brown, cooked")
                ]))
            ),
            MagicMock(
                status_code=200,
                json=MagicMock(return_value=_make_usda_response([
                    _make_usda_food_entry(calories=34.0, protein=2.8, carbs=7.0, fat=0.4, description="Broccoli, steamed")
                ]))
            ),
        ]

        call_count = [0]

        async def mock_post(*args, **kwargs):
            idx = call_count[0]
            call_count[0] += 1
            return usda_responses[idx]

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=mock_post)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "brown rice and steamed broccoli"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 2

        # First item: Brown Rice with USDA data
        assert data["items"][0]["name"] == "Brown Rice"
        assert data["items"][0]["calories"] == 216
        assert data["items"][0]["protein"] == 4.5
        assert data["items"][0]["carbohydrates"] == 44.8
        assert data["items"][0]["fat"] == 1.6
        assert data["items"][0]["dataSource"] == "usda_verified"

        # Second item: Steamed Broccoli with USDA data
        assert data["items"][1]["name"] == "Steamed Broccoli"
        assert data["items"][1]["calories"] == 34
        assert data["items"][1]["protein"] == 2.8
        assert data["items"][1]["carbohydrates"] == 7.0
        assert data["items"][1]["fat"] == 0.4
        assert data["items"][1]["dataSource"] == "usda_verified"


class TestUSDATimeoutFallback:
    """Test USDA timeout fallback: parser handles timeout gracefully, returns ai_estimated items."""

    @pytest.mark.asyncio
    async def test_usda_timeout_returns_ai_estimated(self, async_client):
        """Test that USDA timeout results in ai_estimated items with original OpenAI values.

        Pipeline: /parse → OpenAI returns item → USDA times out → ai_estimated with original values
        """
        openai_items = _make_openai_food_items([
            {"name": "Salmon Fillet", "calories": 208, "protein": 20.0, "carbohydrates": 0.0, "fat": 13.0}
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=httpx.TimeoutException("Connection timed out"))
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "salmon fillet"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1

        item = data["items"][0]
        assert item["name"] == "Salmon Fillet"
        assert item["calories"] == 208
        assert item["protein"] == 20.0
        assert item["carbohydrates"] == 0.0
        assert item["fat"] == 13.0
        assert item["dataSource"] == "ai_estimated"

    @pytest.mark.asyncio
    async def test_usda_timeout_multiple_items_all_fallback(self, async_client):
        """Test that USDA timeout for all items results in all items being ai_estimated."""
        openai_items = _make_openai_food_items([
            {"name": "Pasta", "calories": 220, "protein": 8.0, "carbohydrates": 43.0, "fat": 1.3},
            {"name": "Tomato Sauce", "calories": 74, "protein": 1.5, "carbohydrates": 12.0, "fat": 2.5},
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=httpx.TimeoutException("Request timeout"))
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "pasta with tomato sauce"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 2
        assert all(item["dataSource"] == "ai_estimated" for item in data["items"])
        # Values should be preserved from OpenAI estimates
        assert data["items"][0]["calories"] == 220
        assert data["items"][1]["calories"] == 74


class TestUSDAErrorResponseFallback:
    """Test USDA error response fallback: non-2xx from USDA returns ai_estimated items."""

    @pytest.mark.asyncio
    async def test_usda_500_error_returns_ai_estimated(self, async_client):
        """Test that USDA 500 error results in ai_estimated items.

        Pipeline: /parse → OpenAI returns item → USDA returns 500 → ai_estimated
        """
        openai_items = _make_openai_food_items([
            {"name": "Greek Yogurt", "calories": 100, "protein": 17.0, "carbohydrates": 6.0, "fat": 0.7}
        ])

        usda_response = MagicMock()
        usda_response.status_code = 500

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "greek yogurt"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1

        item = data["items"][0]
        assert item["name"] == "Greek Yogurt"
        assert item["calories"] == 100
        assert item["protein"] == 17.0
        assert item["carbohydrates"] == 6.0
        assert item["fat"] == 0.7
        assert item["dataSource"] == "ai_estimated"

    @pytest.mark.asyncio
    async def test_usda_403_forbidden_returns_ai_estimated(self, async_client):
        """Test that USDA 403 Forbidden error results in ai_estimated items."""
        openai_items = _make_openai_food_items([
            {"name": "Avocado", "calories": 160, "protein": 2.0, "carbohydrates": 8.5, "fat": 14.7}
        ])

        usda_response = MagicMock()
        usda_response.status_code = 403

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "avocado"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1
        assert data["items"][0]["dataSource"] == "ai_estimated"
        assert data["items"][0]["calories"] == 160

    @pytest.mark.asyncio
    async def test_usda_429_rate_limit_returns_ai_estimated(self, async_client):
        """Test that USDA 429 Rate Limit error results in ai_estimated items."""
        openai_items = _make_openai_food_items([
            {"name": "Banana", "calories": 89, "protein": 1.1, "carbohydrates": 22.8, "fat": 0.3}
        ])

        usda_response = MagicMock()
        usda_response.status_code = 429

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "banana"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1
        assert data["items"][0]["dataSource"] == "ai_estimated"
        assert data["items"][0]["calories"] == 89


class TestUSDAEmptyResultsFallback:
    """Test USDA empty results fallback: no matches from USDA returns ai_estimated items."""

    @pytest.mark.asyncio
    async def test_usda_empty_foods_returns_ai_estimated(self, async_client):
        """Test that USDA returning empty foods array results in ai_estimated items.

        Pipeline: /parse → OpenAI returns item → USDA returns 200 with empty foods → ai_estimated
        """
        openai_items = _make_openai_food_items([
            {"name": "Exotic Dragon Fruit Bowl", "calories": 120, "protein": 2.0, "carbohydrates": 25.0, "fat": 1.5}
        ])

        usda_response = MagicMock()
        usda_response.status_code = 200
        usda_response.json.return_value = {"foods": []}

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "exotic dragon fruit bowl"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1

        item = data["items"][0]
        assert item["name"] == "Exotic Dragon Fruit Bowl"
        assert item["calories"] == 120
        assert item["protein"] == 2.0
        assert item["carbohydrates"] == 25.0
        assert item["fat"] == 1.5
        assert item["dataSource"] == "ai_estimated"

    @pytest.mark.asyncio
    async def test_usda_missing_calories_nutrient_returns_ai_estimated(self, async_client):
        """Test that USDA result without calories nutrient falls back to ai_estimated."""
        openai_items = _make_openai_food_items([
            {"name": "Mystery Food", "calories": 150, "protein": 5.0, "carbohydrates": 20.0, "fat": 7.0}
        ])

        # USDA returns a food entry but without the calories nutrient
        usda_response = MagicMock()
        usda_response.status_code = 200
        usda_response.json.return_value = {
            "foods": [{
                "description": "Mystery Food",
                "foodNutrients": [
                    {"nutrientId": NUTRIENT_ID_PROTEIN, "value": 5.0},
                    {"nutrientId": NUTRIENT_ID_CARBS, "value": 20.0},
                ]
            }]
        }

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "mystery food"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1
        assert data["items"][0]["dataSource"] == "ai_estimated"
        assert data["items"][0]["calories"] == 150


class TestMixedUSDAResults:
    """Test mixed results: some items usda_verified, some ai_estimated in same meal."""

    @pytest.mark.asyncio
    async def test_first_item_verified_second_not_found(self, async_client):
        """Test mixed results: first item found in USDA (usda_verified), second not found (ai_estimated).

        Pipeline: /parse → OpenAI returns 2 items → USDA finds first, empty for second
        """
        openai_items = _make_openai_food_items([
            {"name": "Chicken Breast", "calories": 170, "protein": 30.0, "carbohydrates": 1.0, "fat": 4.0},
            {"name": "Homemade Special Sauce", "calories": 45, "protein": 0.5, "carbohydrates": 8.0, "fat": 1.5},
        ])

        # First call: USDA returns match for chicken
        # Second call: USDA returns empty results for sauce
        usda_responses = [
            MagicMock(
                status_code=200,
                json=MagicMock(return_value=_make_usda_response([
                    _make_usda_food_entry(calories=165.0, protein=31.0, carbs=0.0, fat=3.6, description="Chicken, breast")
                ]))
            ),
            MagicMock(
                status_code=200,
                json=MagicMock(return_value={"foods": []})
            ),
        ]

        call_count = [0]

        async def mock_post(*args, **kwargs):
            idx = call_count[0]
            call_count[0] += 1
            return usda_responses[idx]

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=mock_post)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "chicken breast with special sauce"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 2

        # First item: USDA verified
        assert data["items"][0]["name"] == "Chicken Breast"
        assert data["items"][0]["calories"] == 165
        assert data["items"][0]["protein"] == 31.0
        assert data["items"][0]["carbohydrates"] == 0.0
        assert data["items"][0]["fat"] == 3.6
        assert data["items"][0]["dataSource"] == "usda_verified"

        # Second item: AI estimated (no USDA match)
        assert data["items"][1]["name"] == "Homemade Special Sauce"
        assert data["items"][1]["calories"] == 45
        assert data["items"][1]["protein"] == 0.5
        assert data["items"][1]["carbohydrates"] == 8.0
        assert data["items"][1]["fat"] == 1.5
        assert data["items"][1]["dataSource"] == "ai_estimated"

    @pytest.mark.asyncio
    async def test_first_item_timeout_second_verified(self, async_client):
        """Test mixed results: first item timeout (ai_estimated), second USDA verified."""
        openai_items = _make_openai_food_items([
            {"name": "Artisan Bread", "calories": 265, "protein": 9.0, "carbohydrates": 49.0, "fat": 3.2},
            {"name": "Butter", "calories": 102, "protein": 0.1, "carbohydrates": 0.0, "fat": 11.5},
        ])

        # First call: USDA timeout
        # Second call: USDA success for butter
        usda_responses = [
            httpx.TimeoutException("Request timed out"),
            MagicMock(
                status_code=200,
                json=MagicMock(return_value=_make_usda_response([
                    _make_usda_food_entry(calories=717.0, protein=0.9, carbs=0.1, fat=81.1, description="Butter, salted")
                ]))
            ),
        ]

        call_count = [0]

        async def mock_post(*args, **kwargs):
            idx = call_count[0]
            call_count[0] += 1
            result = usda_responses[idx]
            if isinstance(result, Exception):
                raise result
            return result

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=mock_post)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "bread with butter"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 2

        # First item: AI estimated (USDA timeout)
        assert data["items"][0]["name"] == "Artisan Bread"
        assert data["items"][0]["calories"] == 265
        assert data["items"][0]["dataSource"] == "ai_estimated"

        # Second item: USDA verified
        assert data["items"][1]["name"] == "Butter"
        assert data["items"][1]["calories"] == 717
        assert data["items"][1]["protein"] == 0.9
        assert data["items"][1]["carbohydrates"] == 0.1
        assert data["items"][1]["fat"] == 81.1
        assert data["items"][1]["dataSource"] == "usda_verified"

    @pytest.mark.asyncio
    async def test_three_items_mixed_verified_error_empty(self, async_client):
        """Test 3 items: first usda_verified, second USDA error, third USDA empty results.

        This verifies the mixed scenario with multiple different failure modes.
        """
        openai_items = _make_openai_food_items([
            {"name": "Apple", "calories": 95, "protein": 0.5, "carbohydrates": 25.0, "fat": 0.3},
            {"name": "Peanut Butter", "calories": 188, "protein": 8.0, "carbohydrates": 6.0, "fat": 16.0},
            {"name": "Custom Protein Shake", "calories": 250, "protein": 30.0, "carbohydrates": 15.0, "fat": 5.0},
        ])

        # First: USDA success for apple
        # Second: USDA returns 503 error for peanut butter
        # Third: USDA returns empty results for custom protein shake
        usda_responses = [
            MagicMock(
                status_code=200,
                json=MagicMock(return_value=_make_usda_response([
                    _make_usda_food_entry(calories=52.0, protein=0.3, carbs=13.8, fat=0.2, description="Apple, raw")
                ]))
            ),
            MagicMock(status_code=503),
            MagicMock(
                status_code=200,
                json=MagicMock(return_value={"foods": []})
            ),
        ]

        call_count = [0]

        async def mock_post(*args, **kwargs):
            idx = call_count[0]
            call_count[0] += 1
            return usda_responses[idx]

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=mock_post)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "apple with peanut butter and protein shake"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 3

        # First item: USDA verified (Apple)
        assert data["items"][0]["name"] == "Apple"
        assert data["items"][0]["calories"] == 52
        assert data["items"][0]["protein"] == 0.3
        assert data["items"][0]["carbohydrates"] == 13.8
        assert data["items"][0]["fat"] == 0.2
        assert data["items"][0]["dataSource"] == "usda_verified"

        # Second item: AI estimated (USDA 503 error)
        assert data["items"][1]["name"] == "Peanut Butter"
        assert data["items"][1]["calories"] == 188
        assert data["items"][1]["protein"] == 8.0
        assert data["items"][1]["carbohydrates"] == 6.0
        assert data["items"][1]["fat"] == 16.0
        assert data["items"][1]["dataSource"] == "ai_estimated"

        # Third item: AI estimated (USDA empty results)
        assert data["items"][2]["name"] == "Custom Protein Shake"
        assert data["items"][2]["calories"] == 250
        assert data["items"][2]["protein"] == 30.0
        assert data["items"][2]["carbohydrates"] == 15.0
        assert data["items"][2]["fat"] == 5.0
        assert data["items"][2]["dataSource"] == "ai_estimated"


class TestEndToEndParseResponseStructure:
    """Test the full response structure matches expected API contract."""

    @pytest.mark.asyncio
    async def test_response_contains_data_source_field(self, async_client):
        """Verify the response includes dataSource field for each item per API contract."""
        openai_items = _make_openai_food_items([
            {"name": "Oatmeal", "calories": 150, "protein": 5.0, "carbohydrates": 27.0, "fat": 2.5}
        ])

        usda_response = MagicMock()
        usda_response.status_code = 200
        usda_response.json.return_value = _make_usda_response([
            _make_usda_food_entry(calories=71.0, protein=2.5, carbs=12.0, fat=1.5, description="Oatmeal, cooked")
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "oatmeal"})

        assert response.status_code == 200
        data = response.json()

        # Verify response structure
        assert "items" in data
        item = data["items"][0]
        assert "name" in item
        assert "calories" in item
        assert "protein" in item
        assert "carbohydrates" in item
        assert "fat" in item
        assert "dataSource" in item
        assert item["dataSource"] in ("usda_verified", "ai_estimated")

    @pytest.mark.asyncio
    async def test_nutritional_rounding_applied_from_usda(self, async_client):
        """Verify USDA nutritional values are properly rounded: calories to int, macros to 1 decimal."""
        openai_items = _make_openai_food_items([
            {"name": "Egg", "calories": 78, "protein": 6.0, "carbohydrates": 0.6, "fat": 5.3}
        ])

        # USDA returns values with extra precision
        usda_response = MagicMock()
        usda_response.status_code = 200
        usda_response.json.return_value = _make_usda_response([
            _make_usda_food_entry(calories=155.7, protein=12.56, carbs=1.12, fat=10.61, description="Egg, whole")
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(return_value=usda_response)
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "egg"})

        assert response.status_code == 200
        data = response.json()
        item = data["items"][0]

        # Calories rounded to nearest int (155.7 → 156)
        assert item["calories"] == 156
        # Protein rounded to 1 decimal (12.56 → 12.6)
        assert item["protein"] == 12.6
        # Carbs rounded to 1 decimal (1.12 → 1.1)
        assert item["carbohydrates"] == 1.1
        # Fat rounded to 1 decimal (10.61 → 10.6)
        assert item["fat"] == 10.6
        assert item["dataSource"] == "usda_verified"

    @pytest.mark.asyncio
    async def test_usda_http_connection_error_returns_ai_estimated(self, async_client):
        """Test that an HTTP connection error to USDA falls back to ai_estimated."""
        openai_items = _make_openai_food_items([
            {"name": "Rice", "calories": 130, "protein": 2.7, "carbohydrates": 28.0, "fat": 0.3}
        ])

        with patch("app.main.parse_meal_with_openai", new_callable=AsyncMock, return_value=(openai_items, None)):
            with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
                mock_client = AsyncMock()
                mock_client.post = AsyncMock(side_effect=httpx.ConnectError("Connection refused"))
                mock_client.__aenter__ = AsyncMock(return_value=mock_client)
                mock_client.__aexit__ = AsyncMock(return_value=None)
                mock_client_class.return_value = mock_client

                with patch.dict("os.environ", {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"}):
                    async with async_client as client:
                        response = await client.post("/parse", json={"description": "rice"})

        assert response.status_code == 200
        data = response.json()
        assert len(data["items"]) == 1
        assert data["items"][0]["dataSource"] == "ai_estimated"
        assert data["items"][0]["calories"] == 130
