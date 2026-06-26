"""USDA FoodData Central client for verified nutritional data lookup."""

import logging
import os
import time
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

# USDA nutrient IDs
NUTRIENT_ID_CALORIES = 1008  # Energy (kcal)
NUTRIENT_ID_PROTEIN = 1003  # Protein (g)
NUTRIENT_ID_CARBS = 1005  # Carbohydrates (g)
NUTRIENT_ID_FAT = 1004  # Total Fat (g)

# Rate limit tracking
_request_count = 0
_hour_start = time.time()
RATE_LIMIT_MAX = 1000
RATE_LIMIT_WARNING_THRESHOLD = 900


def _get_base_url() -> str:
    """Get the USDA API base URL from environment."""
    url = os.getenv("USDA_API_BASE_URL", "https://api.nal.usda.gov/fdc/v1")
    # Ensure trailing slash for consistent URL joining
    return url.rstrip("/") + "/"


def _get_api_key() -> str:
    """Get the USDA API key from environment."""
    return os.getenv("USDA_API_KEY", "")


def _get_timeout() -> float:
    """Get the USDA request timeout in seconds."""
    return float(os.getenv("USDA_TIMEOUT", "5"))


def _check_rate_limit() -> bool:
    """Check if we've exceeded the hourly rate limit.

    Returns:
        True if rate limit is exceeded (should not make request),
        False if we can proceed.
    """
    global _request_count, _hour_start

    current_time = time.time()
    # Reset counter if an hour has passed
    if current_time - _hour_start >= 3600:
        _request_count = 0
        _hour_start = current_time

    if _request_count >= RATE_LIMIT_MAX:
        logger.warning("USDA API rate limit exceeded (%d requests this hour)", _request_count)
        return True

    if _request_count >= RATE_LIMIT_WARNING_THRESHOLD:
        logger.warning(
            "USDA API rate limit approaching: %d/%d requests this hour",
            _request_count,
            RATE_LIMIT_MAX,
        )

    return False


def _increment_request_count() -> None:
    """Increment the hourly request counter."""
    global _request_count
    _request_count += 1


def reset_rate_limit_tracking() -> None:
    """Reset rate limit tracking. Useful for testing."""
    global _request_count, _hour_start
    _request_count = 0
    _hour_start = time.time()


def get_request_count() -> int:
    """Get the current request count. Useful for testing."""
    return _request_count


# --- Query cleaning and match validation ---

import re

# Words to strip from food names before USDA search (quantities, articles)
_QUANTITY_PATTERN = re.compile(r"^\d+\s*(oz|ounces?|cups?|tbsp|tsp|pieces?|slices?|servings?|large|medium|small|g|grams?|lbs?|pounds?)?\s*", re.IGNORECASE)
_ARTICLE_PATTERN = re.compile(r"\b(a|an|the|of|some|about)\b", re.IGNORECASE)

# Modifiers that semantically change a food item — mismatches should reject
_EXCLUSIVE_MODIFIERS = {
    "white": ["yolk", "whole"],
    "yolk": ["white", "whole"],
    "whole": ["white", "yolk"],
    "breast": ["thigh", "wing", "leg", "drumstick"],
    "thigh": ["breast", "wing", "leg", "drumstick"],
    "wing": ["breast", "thigh", "leg", "drumstick"],
    "skim": ["whole", "2%", "full fat"],
    "nonfat": ["whole", "full fat"],
    "diet": ["regular"],
    "sugar free": ["regular"],
    "light": ["regular", "full"],
    "raw": ["cooked", "fried", "grilled", "baked"],
}


def _clean_search_query(food_name: str) -> str:
    """Clean a food name for better USDA search results.

    Removes quantities, articles, and adds context words for generic foods.
    E.g., "1 large egg" → "egg whole large"
    """
    query = food_name.lower().strip()

    # Remove leading quantities like "1", "2 cups", "3 oz"
    query = _QUANTITY_PATTERN.sub("", query).strip()

    # Remove articles
    query = _ARTICLE_PATTERN.sub(" ", query).strip()

    # Clean up extra spaces
    query = re.sub(r"\s+", " ", query)

    # For generic egg queries without "white" or "yolk", add "whole"
    if re.search(r"\beggs?\b", query) and "white" not in query and "yolk" not in query:
        query = query.replace("egg", "egg whole").replace("eggs", "eggs whole")

    return query


def _find_best_match(food_name: str, foods: list) -> Optional[dict]:
    """Find the best USDA match for a food name, with semantic validation.

    Rejects results that are semantic mismatches (e.g., "egg white" when user said "egg").
    Scores results by relevance and returns the best valid match.

    Returns None if no valid match found.
    """
    food_lower = food_name.lower()
    food_words = set(re.findall(r"\w+", food_lower))

    # Remove quantity words from comparison
    quantity_words = {"1", "2", "3", "4", "5", "6", "7", "8", "9", "10",
                     "one", "two", "three", "large", "medium", "small",
                     "cup", "cups", "oz", "ounce", "ounces", "tbsp", "tsp",
                     "piece", "pieces", "slice", "slices", "serving"}
    food_content_words = food_words - quantity_words

    scored_results = []

    for food in foods:
        description = food.get("description", "").lower()
        desc_words = set(re.findall(r"\w+", description))

        # Check for semantic mismatches using exclusive modifiers
        if _has_semantic_mismatch(food_lower, description):
            logger.debug("Rejecting USDA result '%s' for '%s' (semantic mismatch)", description, food_name)
            continue

        # Score based on word overlap
        overlap = food_content_words & desc_words
        score = len(overlap)

        # Bonus for matching data type
        data_type = food.get("dataType", "")
        if data_type == "Branded" and _looks_branded(food_name):
            score += 3  # Branded bonus for branded queries
        elif data_type in ("Foundation", "SR Legacy") and not _looks_branded(food_name):
            score += 3  # Generic food strongly prefers Foundation/SR Legacy (per 100g, consistent)
        elif data_type == "Branded" and not _looks_branded(food_name):
            score -= 2  # Penalize branded results for generic food queries (inconsistent serving sizes)

        # Bonus if description contains the core food word
        core_food = _get_core_food_word(food_lower)
        if core_food and core_food in description:
            score += 2

        # Penalty if description has many extra words not in the query
        extra_words = desc_words - food_content_words - {"and", "or", "with", "raw", "fresh", "cooked"}
        if len(extra_words) > 5:
            score -= 1

        if score > 0:
            scored_results.append((score, food))

    if not scored_results:
        return None

    # Sort by score descending, return the best
    scored_results.sort(key=lambda x: x[0], reverse=True)
    return scored_results[0][1]


def _has_semantic_mismatch(query: str, description: str) -> bool:
    """Check if a USDA description is a semantic mismatch for the query.

    E.g., query="egg" (no "white") but description contains "egg white" → mismatch.
    """
    for modifier, conflicts in _EXCLUSIVE_MODIFIERS.items():
        # If the USDA description has this modifier
        if modifier in description:
            # But the query does NOT have this modifier
            if modifier not in query:
                # And the query doesn't have any of the conflicting modifiers either
                # (meaning the user was being generic)
                has_any_modifier = any(c in query for c in conflicts + [modifier])
                if not has_any_modifier:
                    # Generic query matched a specific modifier — likely mismatch
                    # But only if the base food word matches
                    # e.g., "egg" + description has "egg white" → mismatch
                    # but "chicken salad" + description has "light" → don't reject
                    base_foods = _get_base_food_words(query)
                    desc_base = _get_base_food_words(description)
                    if base_foods & desc_base:
                        return True
    return False


def _get_base_food_words(text: str) -> set:
    """Extract likely food words from text (nouns, not modifiers)."""
    # Common food base words
    food_words = {"egg", "eggs", "chicken", "beef", "pork", "fish", "salmon", "tuna",
                  "rice", "bread", "milk", "cheese", "yogurt", "butter", "oil",
                  "apple", "banana", "orange", "tomato", "potato", "broccoli",
                  "pasta", "noodle", "tofu", "steak"}
    words = set(re.findall(r"\w+", text.lower()))
    return words & food_words


def _get_core_food_word(text: str) -> Optional[str]:
    """Get the primary food word from a query."""
    base = _get_base_food_words(text)
    if base:
        return next(iter(base))
    # Fallback: longest word that's not a modifier/quantity
    words = re.findall(r"[a-z]+", text.lower())
    skip = {"the", "a", "an", "of", "with", "and", "large", "medium", "small",
            "cup", "cups", "one", "two", "three", "whole", "fresh", "raw"}
    content = [w for w in words if w not in skip and len(w) > 2]
    return content[-1] if content else None


def _looks_branded(food_name: str) -> bool:
    """Check if a food name looks like a branded product (e.g., 'Trader Joe's')."""
    branded_patterns = [
        r"\b(trader joe|kirkland|costco|walmart|kroger|whole foods|safeway)\b",
        r"'s\b",  # possessive like "McDonald's"
        r"\b(brand|organic|original)\b",
    ]
    name_lower = food_name.lower()
    return any(re.search(p, name_lower) for p in branded_patterns)


def extract_nutrients(food_data: dict) -> Optional[dict]:
    """Extract nutritional values from a USDA food result.

    Args:
        food_data: A single food item from the USDA search response (foods[0]).

    Returns:
        A dict with calories, protein, carbohydrates, fat if all nutrients found,
        or None if required nutrients are missing.
    """
    food_nutrients = food_data.get("foodNutrients", [])

    nutrients = {}
    nutrient_map = {
        NUTRIENT_ID_CALORIES: "calories",
        NUTRIENT_ID_PROTEIN: "protein",
        NUTRIENT_ID_CARBS: "carbohydrates",
        NUTRIENT_ID_FAT: "fat",
    }

    for nutrient in food_nutrients:
        nutrient_id = nutrient.get("nutrientId")
        if nutrient_id in nutrient_map:
            value = nutrient.get("value", 0)
            nutrients[nutrient_map[nutrient_id]] = value

    # Only return if we found at least calories
    if "calories" not in nutrients:
        return None

    # Apply rounding rules: calories → nearest int, macros → 1 decimal
    return {
        "calories": round(float(nutrients.get("calories", 0))),
        "protein": round(float(nutrients.get("protein", 0)), 1),
        "carbohydrates": round(float(nutrients.get("carbohydrates", 0)), 1),
        "fat": round(float(nutrients.get("fat", 0)), 1),
    }


async def search_food(food_name: str) -> Optional[dict]:
    """Search USDA FoodData Central for a food item and extract nutrients.

    Uses semantic matching to avoid mismatches (e.g., "egg" matching "egg white").
    Searches with a cleaned query and validates results against the original food name.

    Args:
        food_name: The name of the food item to search for.

    Returns:
        A dict with calories, protein, carbohydrates, fat on success,
        or None on failure (timeout, error, no results, rate limit, or no valid match).
    """
    # Check rate limit before making request
    if _check_rate_limit():
        logger.info("Skipping USDA lookup for '%s' due to rate limit", food_name)
        return None

    base_url = _get_base_url()
    api_key = _get_api_key()
    timeout = _get_timeout()

    if not api_key:
        logger.warning("USDA API key not configured, skipping lookup")
        return None

    url = f"{base_url}foods/search"
    params = {"api_key": api_key}

    # Clean up the query for better USDA search results:
    # Remove quantities like "1", "2 cups", etc. and add "whole" for generic items
    clean_query = _clean_search_query(food_name)

    payload = {
        "query": clean_query,
        "pageSize": 10,
        "dataType": ["Branded", "Foundation", "SR Legacy"],
    }

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(url, params=params, json=payload)

        _increment_request_count()

        if response.status_code != 200:
            logger.warning(
                "USDA API returned status %d for '%s'",
                response.status_code,
                food_name,
            )
            return None

        data = response.json()
        foods = data.get("foods", [])

        if not foods:
            logger.info("USDA API returned no results for '%s'", food_name)
            return None

        # Find the best matching result with validation
        best_result = _find_best_match(food_name, foods)

        if best_result is None:
            logger.info("No valid USDA match for '%s' after validation", food_name)
            return None

        nutrients = extract_nutrients(best_result)

        if nutrients is None:
            logger.info("Could not extract nutrients from USDA result for '%s'", food_name)
            return None

        return nutrients

    except httpx.TimeoutException:
        _increment_request_count()
        logger.warning("USDA API timeout for '%s'", food_name)
        return None
    except httpx.HTTPError as e:
        _increment_request_count()
        logger.warning("USDA API HTTP error for '%s': %s", food_name, str(e))
        return None
    except Exception as e:
        logger.warning("Unexpected error during USDA lookup for '%s': %s", food_name, str(e))
        return None


async def enrich_food_items(food_items: list) -> list:
    """Enrich food items with USDA nutritional data, scaled by portion.

    For each food item, attempts to look up verified nutritional data from USDA.
    If OpenAI estimated a larger portion (higher calories), the USDA per-serving
    values are scaled by the ratio of OpenAI's estimate to USDA's single serving.
    This accounts for "I had a whole bag" vs USDA's per-serving data.

    On success, updates the item's nutritional values and sets dataSource to "usda_verified".
    On failure, retains the original OpenAI estimates with dataSource="ai_estimated".

    Args:
        food_items: List of FoodItem objects from OpenAI parsing.

    Returns:
        The same list with items potentially updated with USDA data.
    """
    from app.models import DataSource

    enriched_items = []

    for item in food_items:
        usda_data = await search_food(item.name)

        if usda_data is not None:
            usda_cal = usda_data["calories"]
            ai_cal = item.calories

            # Calculate serving multiplier:
            # If OpenAI says 580 cal and USDA says 145 cal per serving, that's ~4 servings
            # Only scale if OpenAI's estimate is significantly higher than 1 USDA serving
            if usda_cal > 0 and ai_cal > usda_cal * 1.3:
                # OpenAI thinks it's more than 1 serving — use the ratio as multiplier
                multiplier = round(ai_cal / usda_cal, 1)
            elif usda_cal > 0 and ai_cal < usda_cal * 0.7:
                # OpenAI thinks it's less than 1 serving (e.g., half portion)
                multiplier = round(ai_cal / usda_cal, 1)
            else:
                # Close enough — treat as 1 serving
                multiplier = 1.0

            item.calories = round(usda_data["calories"] * multiplier)
            item.protein = round(usda_data["protein"] * multiplier, 1)
            item.carbohydrates = round(usda_data["carbohydrates"] * multiplier, 1)
            item.fat = round(usda_data["fat"] * multiplier, 1)
            item.dataSource = DataSource.USDA_VERIFIED
        # else: keep original AI estimates with dataSource="ai_estimated"

        enriched_items.append(item)

    return enriched_items
