"""Pydantic models for request/response validation."""

from enum import Enum
from typing import List

from pydantic import BaseModel, Field


class DataSource(str, Enum):
    """Origin of nutritional data for a food item."""

    USDA_VERIFIED = "usda_verified"
    AI_ESTIMATED = "ai_estimated"


class ParseRequest(BaseModel):
    """Request body for the /parse endpoint."""

    description: str = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Natural language meal description (1-500 characters)",
    )


class FoodItem(BaseModel):
    """A single parsed food item with nutritional data."""

    name: str = Field(..., description="Food item name")
    calories: int = Field(..., ge=0, description="Calories in kcal, rounded to nearest whole number")
    protein: float = Field(..., ge=0, description="Protein in grams, 1 decimal place")
    carbohydrates: float = Field(..., ge=0, description="Carbohydrates in grams, 1 decimal place")
    fat: float = Field(..., ge=0, description="Fat in grams, 1 decimal place")
    dataSource: DataSource = Field(
        ..., description='Origin of nutritional data: "usda_verified" or "ai_estimated"'
    )


class ParseResponse(BaseModel):
    """Successful response from the /parse endpoint."""

    items: List[FoodItem]


class ErrorResponse(BaseModel):
    """Error response from the /parse endpoint."""

    error: str = Field(
        ...,
        description="Error type: timeout, rate_limit, service_unavailable, invalid_request, auth_failure, no_food_items",
    )
    message: str = Field(..., description="Human-readable error description")
