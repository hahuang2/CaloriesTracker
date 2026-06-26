"""Tests for the /parse endpoint and /health endpoint."""

import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from httpx import AsyncClient, ASGITransport

from app.main import app
from app.models import DataSource, FoodItem


@pytest.fixture
def async_client():
    """Create an async test client for the FastAPI app."""
    transport = ASGITransport(app=app)
    return AsyncClient(transport=transport, base_url="http://test")


@pytest.fixture
def mock_openai_success():
    """Mock a successful OpenAI response returning parsed food items."""
    food_items = [
        FoodItem(
            name="Grilled Chicken",
            calories=165,
            protein=31.0,
            carbohydrates=0.0,
            fat=3.6,
            dataSource=DataSource.AI_ESTIMATED,
        )
    ]
    with patch(
        "app.main.parse_meal_with_openai",
        new_callable=AsyncMock,
        return_value=(food_items, None),
    ) as mock_openai:
        with patch(
            "app.main.enrich_food_items",
            new_callable=AsyncMock,
            side_effect=lambda items: items,
        ):
            yield mock_openai


@pytest.fixture
def mock_openai_no_items():
    """Mock an OpenAI response with no food items."""
    error = {
        "error": "no_food_items",
        "message": "Could not identify any food items. Please try rephrasing your meal description.",
    }
    with patch(
        "app.main.parse_meal_with_openai",
        new_callable=AsyncMock,
        return_value=(None, error),
    ) as mock:
        yield mock


@pytest.fixture
def mock_openai_timeout():
    """Mock an OpenAI timeout error."""
    error = {
        "error": "timeout",
        "message": "The AI service took too long to respond. Please try again.",
    }
    with patch(
        "app.main.parse_meal_with_openai",
        new_callable=AsyncMock,
        return_value=(None, error),
    ) as mock:
        yield mock


@pytest.mark.asyncio
async def test_health_endpoint(async_client):
    """Test that the health check endpoint returns ok status."""
    async with async_client as client:
        response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_parse_valid_description(async_client, mock_openai_success):
    """Test /parse with a valid meal description returns 200 with items array."""
    async with async_client as client:
        response = await client.post("/parse", json={"description": "grilled chicken and rice"})
    assert response.status_code == 200
    data = response.json()
    assert "items" in data
    assert isinstance(data["items"], list)
    assert len(data["items"]) == 1
    assert data["items"][0]["name"] == "Grilled Chicken"
    assert data["items"][0]["dataSource"] == "ai_estimated"


@pytest.mark.asyncio
async def test_parse_empty_description(async_client):
    """Test /parse rejects empty description."""
    async with async_client as client:
        response = await client.post("/parse", json={"description": ""})
    assert response.status_code == 400
    data = response.json()
    assert data["error"] == "invalid_request"
    assert "message" in data


@pytest.mark.asyncio
async def test_parse_description_too_long(async_client):
    """Test /parse rejects description longer than 500 characters."""
    long_description = "a" * 501
    async with async_client as client:
        response = await client.post("/parse", json={"description": long_description})
    assert response.status_code == 400
    data = response.json()
    assert data["error"] == "invalid_request"
    assert "message" in data


@pytest.mark.asyncio
async def test_parse_description_at_max_length(async_client, mock_openai_success):
    """Test /parse accepts description of exactly 500 characters."""
    description = "a" * 500
    async with async_client as client:
        response = await client.post("/parse", json={"description": description})
    assert response.status_code == 200
    data = response.json()
    assert "items" in data


@pytest.mark.asyncio
async def test_parse_description_at_min_length(async_client, mock_openai_success):
    """Test /parse accepts description of exactly 1 character."""
    async with async_client as client:
        response = await client.post("/parse", json={"description": "a"})
    assert response.status_code == 200
    data = response.json()
    assert "items" in data


@pytest.mark.asyncio
async def test_parse_missing_description(async_client):
    """Test /parse rejects request without description field."""
    async with async_client as client:
        response = await client.post("/parse", json={})
    assert response.status_code == 400
    data = response.json()
    assert data["error"] == "invalid_request"


@pytest.mark.asyncio
async def test_parse_missing_body(async_client):
    """Test /parse rejects request without body."""
    async with async_client as client:
        response = await client.post("/parse", content=b"")
    assert response.status_code == 400
    data = response.json()
    assert data["error"] == "invalid_request"


@pytest.mark.asyncio
async def test_parse_timeout_error(async_client, mock_openai_timeout):
    """Test /parse returns 504 when OpenAI times out."""
    async with async_client as client:
        response = await client.post("/parse", json={"description": "chicken salad"})
    assert response.status_code == 504
    data = response.json()
    assert data["error"] == "timeout"
    assert "message" in data


@pytest.mark.asyncio
async def test_parse_no_food_items(async_client, mock_openai_no_items):
    """Test /parse returns appropriate response when no food items are identified."""
    async with async_client as client:
        response = await client.post("/parse", json={"description": "asdfghjkl"})
    assert response.status_code == 200
    data = response.json()
    assert data["error"] == "no_food_items"
    assert "message" in data


@pytest.mark.asyncio
async def test_parse_multi_item_with_usda_enrichment(async_client):
    """Test /parse with multiple items where USDA enrichment provides verified data for some items.

    This exercises the full pipeline: OpenAI returns multiple items, USDA enrichment
    succeeds for some and fails for others, resulting in mixed dataSource values.
    """
    # OpenAI returns two items with AI estimates
    openai_food_items = [
        FoodItem(
            name="Grilled Chicken",
            calories=170,
            protein=30.0,
            carbohydrates=1.0,
            fat=4.0,
            dataSource=DataSource.AI_ESTIMATED,
        ),
        FoodItem(
            name="Brown Rice",
            calories=215,
            protein=5.0,
            carbohydrates=45.0,
            fat=1.5,
            dataSource=DataSource.AI_ESTIMATED,
        ),
        FoodItem(
            name="Steamed Broccoli",
            calories=55,
            protein=3.7,
            carbohydrates=11.0,
            fat=0.6,
            dataSource=DataSource.AI_ESTIMATED,
        ),
    ]

    # USDA returns verified data for chicken, nothing for rice, verified for broccoli
    usda_search_results = [
        {"calories": 165, "protein": 31.0, "carbohydrates": 0.0, "fat": 3.6},  # chicken - USDA match
        None,  # rice - no USDA match
        {"calories": 34, "protein": 2.8, "carbohydrates": 7.0, "fat": 0.4},  # broccoli - USDA match
    ]

    with patch(
        "app.main.parse_meal_with_openai",
        new_callable=AsyncMock,
        return_value=(openai_food_items, None),
    ):
        with patch(
            "app.usda_client.search_food",
            new_callable=AsyncMock,
            side_effect=usda_search_results,
        ):
            async with async_client as client:
                response = await client.post(
                    "/parse", json={"description": "grilled chicken with brown rice and steamed broccoli"}
                )

    assert response.status_code == 200
    data = response.json()
    assert "items" in data
    assert len(data["items"]) == 3

    # First item: enriched by USDA
    assert data["items"][0]["name"] == "Grilled Chicken"
    assert data["items"][0]["calories"] == 165
    assert data["items"][0]["protein"] == 31.0
    assert data["items"][0]["carbohydrates"] == 0.0
    assert data["items"][0]["fat"] == 3.6
    assert data["items"][0]["dataSource"] == "usda_verified"

    # Second item: retained AI estimate (no USDA match)
    assert data["items"][1]["name"] == "Brown Rice"
    assert data["items"][1]["calories"] == 215
    assert data["items"][1]["protein"] == 5.0
    assert data["items"][1]["carbohydrates"] == 45.0
    assert data["items"][1]["fat"] == 1.5
    assert data["items"][1]["dataSource"] == "ai_estimated"

    # Third item: enriched by USDA
    assert data["items"][2]["name"] == "Steamed Broccoli"
    assert data["items"][2]["calories"] == 34
    assert data["items"][2]["protein"] == 2.8
    assert data["items"][2]["carbohydrates"] == 7.0
    assert data["items"][2]["fat"] == 0.4
    assert data["items"][2]["dataSource"] == "usda_verified"
