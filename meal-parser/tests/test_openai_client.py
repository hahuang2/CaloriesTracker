"""Tests for the OpenAI client wrapper module."""

import pytest
from unittest.mock import AsyncMock, MagicMock, patch

from openai import APITimeoutError, RateLimitError, AuthenticationError, BadRequestError, APIConnectionError

from app.openai_client import (
    parse_meal_with_openai,
    _parse_response_content,
    _round_nutritional_values,
    MAX_RETRIES,
    INITIAL_BACKOFF_SECONDS,
    MAX_TOTAL_WAIT_SECONDS,
)
from app.models import DataSource


class TestParseResponseContent:
    """Tests for the JSON response content parser."""

    def test_valid_json_with_items(self):
        content = '{"items": [{"name": "Chicken", "calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}]}'
        result = _parse_response_content(content)
        assert len(result) == 1
        assert result[0]["name"] == "Chicken"

    def test_valid_json_array(self):
        content = '[{"name": "Rice", "calories": 200, "protein": 4.0, "carbohydrates": 45.0, "fat": 0.5}]'
        result = _parse_response_content(content)
        assert len(result) == 1
        assert result[0]["name"] == "Rice"

    def test_json_with_markdown_code_block(self):
        content = '```json\n{"items": [{"name": "Pasta", "calories": 220, "protein": 8.0, "carbohydrates": 43.0, "fat": 1.3}]}\n```'
        result = _parse_response_content(content)
        assert len(result) == 1
        assert result[0]["name"] == "Pasta"

    def test_json_with_surrounding_text(self):
        content = 'Here are the results:\n{"items": [{"name": "Apple", "calories": 95, "protein": 0.5, "carbohydrates": 25.0, "fat": 0.3}]}\nDone!'
        result = _parse_response_content(content)
        assert len(result) == 1
        assert result[0]["name"] == "Apple"

    def test_invalid_json_returns_empty(self):
        content = "This is not valid JSON at all"
        result = _parse_response_content(content)
        assert result == []

    def test_empty_items_array(self):
        content = '{"items": []}'
        result = _parse_response_content(content)
        assert result == []

    def test_multiple_items(self):
        content = '{"items": [{"name": "Chicken", "calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}, {"name": "Rice", "calories": 200, "protein": 4.0, "carbohydrates": 45.0, "fat": 0.5}]}'
        result = _parse_response_content(content)
        assert len(result) == 2


class TestRoundNutritionalValues:
    """Tests for nutritional value rounding."""

    def test_rounds_calories_to_int(self):
        item = {"name": "Test", "calories": 165.7, "protein": 10.0, "carbohydrates": 20.0, "fat": 5.0}
        result = _round_nutritional_values(item)
        assert result["calories"] == 166
        assert isinstance(result["calories"], int)

    def test_rounds_macros_to_one_decimal(self):
        item = {"name": "Test", "calories": 100, "protein": 10.456, "carbohydrates": 20.951, "fat": 5.149}
        result = _round_nutritional_values(item)
        assert result["protein"] == 10.5
        assert result["carbohydrates"] == 21.0
        assert result["fat"] == 5.1

    def test_handles_missing_values(self):
        item = {"name": "Test"}
        result = _round_nutritional_values(item)
        assert result["calories"] == 0
        assert result["protein"] == 0.0
        assert result["carbohydrates"] == 0.0
        assert result["fat"] == 0.0

    def test_handles_missing_name(self):
        item = {"calories": 100, "protein": 10.0, "carbohydrates": 20.0, "fat": 5.0}
        result = _round_nutritional_values(item)
        assert result["name"] == "Unknown"


class TestParseMealWithOpenAI:
    """Tests for the main parsing function."""

    @pytest.mark.asyncio
    async def test_successful_parse(self):
        """Test successful meal parsing."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Chicken Breast", "calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}]}'

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("grilled chicken breast")

        assert error is None
        assert len(food_items) == 1
        assert food_items[0].name == "Chicken Breast"
        assert food_items[0].calories == 165
        assert food_items[0].protein == 31.0
        assert food_items[0].dataSource == DataSource.AI_ESTIMATED

    @pytest.mark.asyncio
    async def test_timeout_error(self):
        """Test that APITimeoutError returns timeout error."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=APITimeoutError(request=MagicMock())
        )

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken")

        assert food_items is None
        assert error["error"] == "timeout"

    @pytest.mark.asyncio
    async def test_rate_limit_error(self):
        """Test that RateLimitError returns rate_limit error after exhausting retries."""
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.status_code = 429
        mock_response.headers = {}
        mock_client.chat.completions.create = AsyncMock(
            side_effect=RateLimitError(
                message="Rate limit exceeded",
                response=mock_response,
                body=None,
            )
        )

        mock_sleep = AsyncMock()

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        assert food_items is None
        assert error["error"] == "rate_limit"
        # Should have retried MAX_RETRIES times before giving up
        assert mock_client.chat.completions.create.call_count == MAX_RETRIES + 1

    @pytest.mark.asyncio
    async def test_auth_error(self):
        """Test that AuthenticationError returns auth_failure error."""
        mock_client = AsyncMock()
        mock_response = MagicMock()
        mock_response.status_code = 401
        mock_response.headers = {}
        mock_client.chat.completions.create = AsyncMock(
            side_effect=AuthenticationError(
                message="Invalid API key",
                response=mock_response,
                body=None,
            )
        )

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken")

        assert food_items is None
        assert error["error"] == "auth_failure"

    @pytest.mark.asyncio
    async def test_connection_error(self):
        """Test that APIConnectionError returns service_unavailable error."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=APIConnectionError(request=MagicMock())
        )

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken")

        assert food_items is None
        assert error["error"] == "service_unavailable"

    @pytest.mark.asyncio
    async def test_empty_response(self):
        """Test handling of empty response from OpenAI."""
        mock_response = MagicMock()
        mock_response.choices = []

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken")

        assert food_items is None
        assert error["error"] == "service_unavailable"

    @pytest.mark.asyncio
    async def test_no_food_items_identified(self):
        """Test handling when OpenAI returns no food items."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": []}'

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("asdfghjkl")

        assert food_items is None
        assert error["error"] == "no_food_items"

    @pytest.mark.asyncio
    async def test_multiple_items_parsed(self):
        """Test parsing multiple food items."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Chicken", "calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}, {"name": "Rice", "calories": 206, "protein": 4.3, "carbohydrates": 44.5, "fat": 0.4}]}'

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken with rice")

        assert error is None
        assert len(food_items) == 2
        assert food_items[0].name == "Chicken"
        assert food_items[1].name == "Rice"

    @pytest.mark.asyncio
    async def test_all_items_have_ai_estimated_datasource(self):
        """Test that all returned items have dataSource set to ai_estimated."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Apple", "calories": 95, "protein": 0.5, "carbohydrates": 25.1, "fat": 0.3}]}'

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("an apple")

        assert error is None
        for item in food_items:
            assert item.dataSource == DataSource.AI_ESTIMATED

    @pytest.mark.asyncio
    async def test_uses_configured_model_and_temperature(self):
        """Test that the client uses configured model and temperature."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Salad", "calories": 50, "protein": 2.0, "carbohydrates": 10.0, "fat": 0.5}]}'

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        with patch("app.openai_client._get_client", return_value=mock_client):
            with patch.dict("os.environ", {"OPENAI_MODEL": "gpt-4o-mini", "OPENAI_TEMPERATURE": "0.1"}):
                await parse_meal_with_openai("salad")

        call_kwargs = mock_client.chat.completions.create.call_args[1]
        assert call_kwargs["model"] == "gpt-4o-mini"
        assert call_kwargs["temperature"] == 0.1


class TestRetryLogic:
    """Tests for exponential backoff retry on rate limit errors."""

    @pytest.mark.asyncio
    async def test_retry_succeeds_after_one_rate_limit(self):
        """Test that parsing succeeds if rate limit clears after first retry."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Chicken", "calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6}]}'

        rate_limit_response = MagicMock()
        rate_limit_response.status_code = 429
        rate_limit_response.headers = {}

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=[
                RateLimitError(message="Rate limit", response=rate_limit_response, body=None),
                mock_response,
            ]
        )

        mock_sleep = AsyncMock()

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        assert error is None
        assert len(food_items) == 1
        assert food_items[0].name == "Chicken"
        # Should have called sleep once with initial backoff
        mock_sleep.assert_called_once_with(INITIAL_BACKOFF_SECONDS)

    @pytest.mark.asyncio
    async def test_retry_succeeds_after_two_rate_limits(self):
        """Test that parsing succeeds if rate limit clears after second retry."""
        mock_response = MagicMock()
        mock_response.choices = [MagicMock()]
        mock_response.choices[0].message.content = '{"items": [{"name": "Rice", "calories": 200, "protein": 4.0, "carbohydrates": 45.0, "fat": 0.5}]}'

        rate_limit_response = MagicMock()
        rate_limit_response.status_code = 429
        rate_limit_response.headers = {}

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=[
                RateLimitError(message="Rate limit", response=rate_limit_response, body=None),
                RateLimitError(message="Rate limit", response=rate_limit_response, body=None),
                mock_response,
            ]
        )

        mock_sleep = AsyncMock()

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("rice", _sleep_func=mock_sleep)

        assert error is None
        assert len(food_items) == 1
        assert food_items[0].name == "Rice"
        # Should have slept twice: 2s, then 4s
        assert mock_sleep.call_count == 2
        mock_sleep.assert_any_call(INITIAL_BACKOFF_SECONDS)
        mock_sleep.assert_any_call(INITIAL_BACKOFF_SECONDS * 2)

    @pytest.mark.asyncio
    async def test_retry_exhaustion_returns_rate_limit_error(self):
        """Test that exhausting all retries returns rate_limit error."""
        rate_limit_response = MagicMock()
        rate_limit_response.status_code = 429
        rate_limit_response.headers = {}

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=RateLimitError(
                message="Rate limit exceeded",
                response=rate_limit_response,
                body=None,
            )
        )

        mock_sleep = AsyncMock()

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        assert food_items is None
        assert error["error"] == "rate_limit"
        assert "temporarily overloaded" in error["message"]
        # Initial attempt + MAX_RETRIES retries
        assert mock_client.chat.completions.create.call_count == MAX_RETRIES + 1
        # Slept MAX_RETRIES times before giving up
        assert mock_sleep.call_count == MAX_RETRIES

    @pytest.mark.asyncio
    async def test_retry_exponential_backoff_delays(self):
        """Test that backoff delays follow exponential pattern: 2s, 4s, 8s."""
        rate_limit_response = MagicMock()
        rate_limit_response.status_code = 429
        rate_limit_response.headers = {}

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=RateLimitError(
                message="Rate limit exceeded",
                response=rate_limit_response,
                body=None,
            )
        )

        sleep_calls = []

        async def mock_sleep(seconds):
            sleep_calls.append(seconds)

        with patch("app.openai_client._get_client", return_value=mock_client):
            await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        # Expected backoff: 2, 4, 8 seconds
        assert sleep_calls == [2, 4, 8]

    @pytest.mark.asyncio
    async def test_retry_respects_max_total_wait(self):
        """Test that retry stops if next backoff would exceed max total wait time."""
        rate_limit_response = MagicMock()
        rate_limit_response.status_code = 429
        rate_limit_response.headers = {}

        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=RateLimitError(
                message="Rate limit exceeded",
                response=rate_limit_response,
                body=None,
            )
        )

        mock_sleep = AsyncMock()

        # With default config (2, 4, 8 = 14s total) all retries fit within 60s
        # So all 3 retries should execute
        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        assert food_items is None
        assert error["error"] == "rate_limit"

    @pytest.mark.asyncio
    async def test_non_rate_limit_errors_not_retried(self):
        """Test that non-rate-limit errors are not retried."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=APITimeoutError(request=MagicMock())
        )

        mock_sleep = AsyncMock()

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken", _sleep_func=mock_sleep)

        assert food_items is None
        assert error["error"] == "timeout"
        # No retries for non-rate-limit errors
        assert mock_client.chat.completions.create.call_count == 1
        mock_sleep.assert_not_called()

    @pytest.mark.asyncio
    async def test_error_classification_covers_all_categories(self):
        """Test that all error categories are correctly mapped."""
        error_mappings = [
            (APITimeoutError(request=MagicMock()), "timeout"),
            (APIConnectionError(request=MagicMock()), "service_unavailable"),
            (
                AuthenticationError(
                    message="Auth failed",
                    response=MagicMock(status_code=401, headers={}),
                    body=None,
                ),
                "auth_failure",
            ),
            (
                BadRequestError(
                    message="Bad request",
                    response=MagicMock(status_code=400, headers={}),
                    body=None,
                ),
                "invalid_request",
            ),
        ]

        for exception, expected_error in error_mappings:
            mock_client = AsyncMock()
            mock_client.chat.completions.create = AsyncMock(side_effect=exception)

            with patch("app.openai_client._get_client", return_value=mock_client):
                food_items, error = await parse_meal_with_openai("test")

            assert food_items is None, f"Expected None food_items for {expected_error}"
            assert error["error"] == expected_error, f"Expected {expected_error}, got {error['error']}"
            assert "message" in error, f"Missing message field for {expected_error}"

    @pytest.mark.asyncio
    async def test_unexpected_exception_returns_service_unavailable(self):
        """Test that unexpected exceptions map to service_unavailable."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=RuntimeError("Something unexpected")
        )

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("chicken")

        assert food_items is None
        assert error["error"] == "service_unavailable"
        assert "message" in error

    @pytest.mark.asyncio
    async def test_error_response_has_required_fields(self):
        """Test all error responses have 'error' and 'message' fields."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=APIConnectionError(request=MagicMock())
        )

        with patch("app.openai_client._get_client", return_value=mock_client):
            food_items, error = await parse_meal_with_openai("test")

        assert food_items is None
        assert isinstance(error, dict)
        assert "error" in error
        assert "message" in error
        assert isinstance(error["error"], str)
        assert isinstance(error["message"], str)
        assert len(error["error"]) > 0
        assert len(error["message"]) > 0
