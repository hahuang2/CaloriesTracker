"""FastAPI application entry point for the Meal Parser service."""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from dotenv import load_dotenv

from app.models import ErrorResponse, ParseRequest, ParseResponse
from app.openai_client import parse_meal_with_openai
from app.usda_client import enrich_food_items

load_dotenv()

app = FastAPI(title="Meal Parser", version="0.1.0")

# Map error types to HTTP status codes
ERROR_STATUS_CODES = {
    "timeout": 504,
    "rate_limit": 429,
    "service_unavailable": 502,
    "auth_failure": 502,
    "invalid_request": 400,
    "no_food_items": 200,
}


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Convert FastAPI validation errors to the standard error response format."""
    return JSONResponse(
        status_code=400,
        content=ErrorResponse(
            error="invalid_request",
            message="Invalid request: description must be between 1 and 500 characters",
        ).model_dump(),
    )


@app.get("/health")
async def health():
    """Health check endpoint."""
    return {"status": "ok"}


@app.post(
    "/parse",
    response_model=ParseResponse,
    responses={
        400: {"model": ErrorResponse, "description": "Invalid request"},
        429: {"model": ErrorResponse, "description": "Rate limit exceeded"},
        500: {"model": ErrorResponse, "description": "Service error"},
        502: {"model": ErrorResponse, "description": "AI service unavailable"},
        504: {"model": ErrorResponse, "description": "AI service timeout"},
    },
)
async def parse_meal(request: ParseRequest):
    """Parse a natural language meal description into structured food items.

    Receives a meal description (1-500 characters) and returns identified
    food items with nutritional data.
    """
    food_items, error = await parse_meal_with_openai(request.description)

    if error:
        error_type = error["error"]
        status_code = ERROR_STATUS_CODES.get(error_type, 500)

        # For no_food_items, return 200 with empty items (per API contract)
        if error_type == "no_food_items":
            return JSONResponse(
                status_code=200,
                content=ErrorResponse(
                    error=error["error"],
                    message=error["message"],
                ).model_dump(),
            )

        return JSONResponse(
            status_code=status_code,
            content=ErrorResponse(
                error=error["error"],
                message=error["message"],
            ).model_dump(),
        )

    # Enrich food items with USDA verified nutritional data
    food_items = await enrich_food_items(food_items)

    return ParseResponse(items=food_items)
