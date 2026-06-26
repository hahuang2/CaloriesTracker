"""Tests for the USDA FoodData Central client module."""

import pytest
from unittest.mock import AsyncMock, patch, MagicMock
import httpx

from app.usda_client import (
    extract_nutrients,
    search_food,
    enrich_food_items,
    reset_rate_limit_tracking,
    get_request_count,
    NUTRIENT_ID_CALORIES,
    NUTRIENT_ID_PROTEIN,
    NUTRIENT_ID_CARBS,
    NUTRIENT_ID_FAT,
    RATE_LIMIT_MAX,
    RATE_LIMIT_WARNING_THRESHOLD,
)
from app.models import DataSource, FoodItem


@pytest.fixture(autouse=True)
def reset_rate_limit():
    """Reset rate limit tracking before each test."""
    reset_rate_limit_tracking()
    yield


def _make_usda_food_result(
    calories=165.0, protein=31.0, carbs=0.0, fat=3.6, description="Chicken, breast"
):
    """Helper to create a mock USDA food result."""
    return {
        "description": description,
        "foodNutrients": [
            {"nutrientId": NUTRIENT_ID_CALORIES, "value": calories},
            {"nutrientId": NUTRIENT_ID_PROTEIN, "value": protein},
            {"nutrientId": NUTRIENT_ID_CARBS, "value": carbs},
            {"nutrientId": NUTRIENT_ID_FAT, "value": fat},
        ],
    }


def _make_usda_search_response(foods=None):
    """Helper to create a mock USDA search response."""
    if foods is None:
        foods = [_make_usda_food_result()]
    return {"foods": foods}


class TestExtractNutrients:
    """Tests for nutrient extraction from USDA response data."""

    def test_extracts_all_nutrients(self):
        food_data = _make_usda_food_result(
            calories=165.3, protein=31.02, carbs=0.04, fat=3.57
        )
        result = extract_nutrients(food_data)
        assert result is not None
        assert result["calories"] == 165
        assert result["protein"] == 31.0
        assert result["carbohydrates"] == 0.0
        assert result["fat"] == 3.6

    def test_rounds_calories_to_nearest_int(self):
        food_data = _make_usda_food_result(calories=165.7)
        result = extract_nutrients(food_data)
        assert result["calories"] == 166

    def test_rounds_macros_to_one_decimal(self):
        food_data = _make_usda_food_result(protein=31.456, carbs=10.951, fat=5.149)
        result = extract_nutrients(food_data)
        assert result["protein"] == 31.5
        assert result["carbohydrates"] == 11.0
        assert result["fat"] == 5.1

    def test_returns_none_when_no_calories(self):
        food_data = {
            "foodNutrients": [
                {"nutrientId": NUTRIENT_ID_PROTEIN, "value": 31.0},
                {"nutrientId": NUTRIENT_ID_CARBS, "value": 0.0},
                {"nutrientId": NUTRIENT_ID_FAT, "value": 3.6},
            ]
        }
        result = extract_nutrients(food_data)
        assert result is None

    def test_returns_zeros_for_missing_macros(self):
        food_data = {
            "foodNutrients": [
                {"nutrientId": NUTRIENT_ID_CALORIES, "value": 165.0},
            ]
        }
        result = extract_nutrients(food_data)
        assert result is not None
        assert result["calories"] == 165
        assert result["protein"] == 0.0
        assert result["carbohydrates"] == 0.0
        assert result["fat"] == 0.0

    def test_handles_empty_food_nutrients(self):
        food_data = {"foodNutrients": []}
        result = extract_nutrients(food_data)
        assert result is None

    def test_handles_missing_food_nutrients_key(self):
        food_data = {}
        result = extract_nutrients(food_data)
        assert result is None

    def test_ignores_irrelevant_nutrient_ids(self):
        food_data = {
            "foodNutrients": [
                {"nutrientId": NUTRIENT_ID_CALORIES, "value": 100.0},
                {"nutrientId": 1234, "value": 999.0},  # irrelevant nutrient
                {"nutrientId": NUTRIENT_ID_PROTEIN, "value": 10.0},
            ]
        }
        result = extract_nutrients(food_data)
        assert result["calories"] == 100
        assert result["protein"] == 10.0


class TestSearchFood:
    """Tests for USDA food search."""

    @pytest.mark.asyncio
    async def test_successful_search(self):
        """Test successful USDA food search returns nutrients."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict(
                "os.environ",
                {"USDA_API_KEY": "test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"},
            ):
                result = await search_food("chicken breast")

        assert result is not None
        assert result["calories"] == 165
        assert result["protein"] == 31.0
        assert result["carbohydrates"] == 0.0
        assert result["fat"] == 3.6

    @pytest.mark.asyncio
    async def test_timeout_returns_none(self):
        """Test that a timeout returns None (fallback to AI estimates)."""
        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(side_effect=httpx.TimeoutException("timed out"))
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                result = await search_food("chicken breast")

        assert result is None

    @pytest.mark.asyncio
    async def test_non_200_status_returns_none(self):
        """Test that a non-2xx response returns None."""
        mock_response = MagicMock()
        mock_response.status_code = 500

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                result = await search_food("chicken breast")

        assert result is None

    @pytest.mark.asyncio
    async def test_empty_results_returns_none(self):
        """Test that empty search results returns None."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"foods": []}

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                result = await search_food("xyznonexistentfood")

        assert result is None

    @pytest.mark.asyncio
    async def test_rate_limit_exceeded_returns_none(self):
        """Test that exceeding rate limit skips USDA lookup."""
        import app.usda_client as usda_module

        usda_module._request_count = RATE_LIMIT_MAX

        with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
            result = await search_food("chicken breast")

        assert result is None

    @pytest.mark.asyncio
    async def test_missing_api_key_returns_none(self):
        """Test that missing API key returns None."""
        with patch.dict("os.environ", {"USDA_API_KEY": ""}):
            result = await search_food("chicken breast")

        assert result is None

    @pytest.mark.asyncio
    async def test_increments_request_count_on_success(self):
        """Test that request count is incremented after a successful call."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                await search_food("chicken")

        assert get_request_count() == 1

    @pytest.mark.asyncio
    async def test_passes_api_key_as_query_param(self):
        """Test that API key is passed as api_key query parameter."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict(
                "os.environ",
                {"USDA_API_KEY": "my-test-key", "USDA_API_BASE_URL": "https://api.nal.usda.gov/fdc/v1"},
            ):
                await search_food("chicken")

        # Verify the post call included api_key as query param
        call_kwargs = mock_client.post.call_args
        assert call_kwargs[1]["params"]["api_key"] == "my-test-key"

    @pytest.mark.asyncio
    async def test_sends_correct_payload(self):
        """Test that the correct search payload is sent."""
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                await search_food("brown rice")

        call_kwargs = mock_client.post.call_args
        assert call_kwargs[1]["json"] == {"query": "brown rice", "pageSize": 1}


class TestEnrichFoodItems:
    """Tests for the food item enrichment pipeline."""

    @pytest.mark.asyncio
    async def test_enriches_item_with_usda_data(self):
        """Test that items are enriched with USDA data on success."""
        food_items = [
            FoodItem(
                name="Chicken Breast",
                calories=170,
                protein=30.0,
                carbohydrates=1.0,
                fat=4.0,
                dataSource=DataSource.AI_ESTIMATED,
            )
        ]

        usda_result = {"calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}

        with patch("app.usda_client.search_food", new_callable=AsyncMock) as mock_search:
            mock_search.return_value = usda_result
            result = await enrich_food_items(food_items)

        assert len(result) == 1
        assert result[0].calories == 165
        assert result[0].protein == 31.0
        assert result[0].carbohydrates == 0.0
        assert result[0].fat == 3.6
        assert result[0].dataSource == DataSource.USDA_VERIFIED

    @pytest.mark.asyncio
    async def test_retains_ai_estimates_on_failure(self):
        """Test that items retain AI estimates when USDA lookup fails."""
        food_items = [
            FoodItem(
                name="Exotic Fruit",
                calories=50,
                protein=1.0,
                carbohydrates=12.0,
                fat=0.3,
                dataSource=DataSource.AI_ESTIMATED,
            )
        ]

        with patch("app.usda_client.search_food", new_callable=AsyncMock) as mock_search:
            mock_search.return_value = None
            result = await enrich_food_items(food_items)

        assert len(result) == 1
        assert result[0].calories == 50
        assert result[0].protein == 1.0
        assert result[0].carbohydrates == 12.0
        assert result[0].fat == 0.3
        assert result[0].dataSource == DataSource.AI_ESTIMATED

    @pytest.mark.asyncio
    async def test_mixed_results(self):
        """Test that some items get USDA data while others retain AI estimates."""
        food_items = [
            FoodItem(
                name="Chicken",
                calories=170,
                protein=30.0,
                carbohydrates=1.0,
                fat=4.0,
                dataSource=DataSource.AI_ESTIMATED,
            ),
            FoodItem(
                name="Unknown Berry",
                calories=30,
                protein=0.5,
                carbohydrates=7.0,
                fat=0.2,
                dataSource=DataSource.AI_ESTIMATED,
            ),
        ]

        usda_results = [
            {"calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6},
            None,  # USDA lookup failed for second item
        ]

        with patch("app.usda_client.search_food", new_callable=AsyncMock) as mock_search:
            mock_search.side_effect = usda_results
            result = await enrich_food_items(food_items)

        assert len(result) == 2
        # First item: enriched with USDA data
        assert result[0].dataSource == DataSource.USDA_VERIFIED
        assert result[0].calories == 165
        # Second item: retains AI estimate
        assert result[1].dataSource == DataSource.AI_ESTIMATED
        assert result[1].calories == 30

    @pytest.mark.asyncio
    async def test_empty_items_list(self):
        """Test that an empty list returns an empty list."""
        result = await enrich_food_items([])
        assert result == []


class TestRateLimitTracking:
    """Tests for rate limit tracking behavior."""

    @pytest.mark.asyncio
    async def test_warning_logged_above_threshold(self):
        """Test that a warning is logged when above 900 requests."""
        import app.usda_client as usda_module

        usda_module._request_count = RATE_LIMIT_WARNING_THRESHOLD

        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                with patch("app.usda_client.logger") as mock_logger:
                    result = await search_food("chicken")

        # Should still return results (not blocked yet)
        assert result is not None
        # Warning should have been logged
        mock_logger.warning.assert_called()

    @pytest.mark.asyncio
    async def test_counter_resets_after_hour(self):
        """Test that the request counter resets after an hour."""
        import app.usda_client as usda_module
        import time

        usda_module._request_count = RATE_LIMIT_MAX
        usda_module._hour_start = time.time() - 3601  # More than 1 hour ago

        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = _make_usda_search_response()

        with patch("app.usda_client.httpx.AsyncClient") as mock_client_class:
            mock_client = AsyncMock()
            mock_client.post = AsyncMock(return_value=mock_response)
            mock_client.__aenter__ = AsyncMock(return_value=mock_client)
            mock_client.__aexit__ = AsyncMock(return_value=None)
            mock_client_class.return_value = mock_client

            with patch.dict("os.environ", {"USDA_API_KEY": "test-key"}):
                result = await search_food("chicken")

        # Should succeed because counter was reset
        assert result is not None
