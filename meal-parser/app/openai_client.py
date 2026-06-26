"""OpenAI client wrapper for meal parsing with structured JSON extraction."""

import asyncio
import json
import os
from typing import List

from openai import AsyncOpenAI, APIConnectionError, APITimeoutError, RateLimitError, AuthenticationError, BadRequestError

from app.models import DataSource, FoodItem

# Retry configuration for rate limit errors
MAX_RETRIES = 3
MAX_TOTAL_WAIT_SECONDS = 60
INITIAL_BACKOFF_SECONDS = 2

# System prompt instructing the model to identify food items and estimate nutritional values
SYSTEM_PROMPT = """You are a nutrition analysis assistant. Given a natural language meal description, identify all individual food items and estimate their nutritional values.

You MUST respond with valid JSON only. No explanation, no markdown, no extra text.

Output format:
{
  "items": [
    {
      "name": "grilled chicken breast",
      "calories": 165,
      "protein": 31.0,
      "carbohydrates": 0.0,
      "fat": 3.6
    }
  ]
}

Rules:
- Identify each distinct food item separately
- ALWAYS include preparation method in the name (grilled, fried, baked, steamed, raw, etc.)
- ALWAYS include the specific cut or type (breast, thigh, whole, white, brown, etc.)
- For restaurant meals, infer the preparation (e.g., Chipotle chicken = "grilled chicken breast")
- Use descriptive names that would match a food database search (e.g., "brown rice, cooked" not just "rice")
- Estimate calories in kcal as a whole number
- Estimate protein, carbohydrates, and fat in grams with one decimal place
- Use reasonable portion sizes if not specified
- If the description mentions quantities, use them for estimation
- All nutritional values must be non-negative
- If you cannot identify any food items, return {"items": []}
"""


def _get_client() -> AsyncOpenAI:
    """Create an AsyncOpenAI client with configured timeout."""
    timeout = float(os.getenv("OPENAI_TIMEOUT", "15"))
    return AsyncOpenAI(
        api_key=os.getenv("OPENAI_API_KEY"),
        timeout=timeout,
    )


def _round_nutritional_values(item: dict) -> dict:
    """Round nutritional values: calories to int, macros to 1 decimal place."""
    return {
        "name": str(item.get("name", "Unknown")),
        "calories": round(float(item.get("calories", 0))),
        "protein": round(float(item.get("protein", 0)), 1),
        "carbohydrates": round(float(item.get("carbohydrates", 0)), 1),
        "fat": round(float(item.get("fat", 0)), 1),
    }


def _parse_response_content(content: str) -> List[dict]:
    """Parse the OpenAI response content into a list of food item dicts.

    Handles cases where the response may not be perfectly formatted JSON.
    """
    # Try to extract JSON from the response
    content = content.strip()

    # Handle markdown code blocks if present
    if content.startswith("```"):
        # Remove opening code block (```json or ```)
        first_newline = content.index("\n")
        content = content[first_newline + 1:]
        # Remove closing code block
        if content.endswith("```"):
            content = content[:-3].strip()

    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        # Try to find JSON object in the content
        start = content.find("{")
        end = content.rfind("}") + 1
        if start != -1 and end > start:
            try:
                data = json.loads(content[start:end])
            except json.JSONDecodeError:
                return []
        else:
            return []

    # Extract items from the parsed data
    if isinstance(data, dict) and "items" in data:
        items = data["items"]
    elif isinstance(data, list):
        items = data
    else:
        return []

    if not isinstance(items, list):
        return []

    return items


async def parse_meal_with_openai(
    description: str,
    _sleep_func=None,
) -> tuple[List[FoodItem] | None, dict | None]:
    """Parse a meal description using OpenAI and return structured food items.

    Implements exponential backoff retry for rate limit (429) errors.
    Max 3 retries with backoff delays of 2s, 4s, 8s. Total wait capped at 60s.

    Args:
        description: Natural language meal description (1-500 chars).
        _sleep_func: Optional override for asyncio.sleep (used in testing).

    Returns:
        A tuple of (food_items, error). On success, food_items is a list of FoodItem
        and error is None. On failure, food_items is None and error is a dict with
        'error' and 'message' keys.
    """
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    temperature = float(os.getenv("OPENAI_TEMPERATURE", "0.1"))

    client = _get_client()
    sleep = _sleep_func or asyncio.sleep

    total_waited = 0.0
    attempt = 0

    while True:
        try:
            response = await client.chat.completions.create(
                model=model,
                temperature=temperature,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": description},
                ],
            )
            break  # Success, exit retry loop
        except RateLimitError:
            attempt += 1
            if attempt > MAX_RETRIES:
                return None, {
                    "error": "rate_limit",
                    "message": "The AI service is temporarily overloaded. Please try again later.",
                }
            backoff = INITIAL_BACKOFF_SECONDS * (2 ** (attempt - 1))
            if total_waited + backoff > MAX_TOTAL_WAIT_SECONDS:
                return None, {
                    "error": "rate_limit",
                    "message": "The AI service is temporarily overloaded. Please try again later.",
                }
            await sleep(backoff)
            total_waited += backoff
            continue
        except APITimeoutError:
            return None, {
                "error": "timeout",
                "message": "The AI service took too long to respond. Please try again.",
            }
        except AuthenticationError:
            return None, {
                "error": "auth_failure",
                "message": "AI service authentication failed. Please contact support.",
            }
        except BadRequestError:
            return None, {
                "error": "invalid_request",
                "message": "The request could not be processed. Please try rephrasing your meal description.",
            }
        except APIConnectionError:
            return None, {
                "error": "service_unavailable",
                "message": "The AI service is currently unavailable. Please try again later.",
            }
        except Exception:
            return None, {
                "error": "service_unavailable",
                "message": "An unexpected error occurred. Please try again later.",
            }

    # Extract content from the response
    content = response.choices[0].message.content if response.choices else None
    if not content:
        return None, {
            "error": "service_unavailable",
            "message": "The AI service returned an empty response. Please try again.",
        }

    # Parse the JSON response
    raw_items = _parse_response_content(content)

    if not raw_items:
        return None, {
            "error": "no_food_items",
            "message": "Could not identify any food items. Please try rephrasing your meal description.",
        }

    # Round values and create FoodItem instances
    food_items = []
    for raw_item in raw_items:
        try:
            rounded = _round_nutritional_values(raw_item)
            food_item = FoodItem(
                name=rounded["name"],
                calories=rounded["calories"],
                protein=rounded["protein"],
                carbohydrates=rounded["carbohydrates"],
                fat=rounded["fat"],
                dataSource=DataSource.AI_ESTIMATED,
            )
            food_items.append(food_item)
        except (ValueError, TypeError, KeyError):
            # Skip malformed items
            continue

    if not food_items:
        return None, {
            "error": "no_food_items",
            "message": "Could not identify any food items. Please try rephrasing your meal description.",
        }

    return food_items, None
