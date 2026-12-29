"""LLM vision listing suggestions + seller category helpers (v1.0.14).

The Gemini key lives ONLY in the backend environment
(GEMINI_API_KEY, set in Railway). It never ships in the app, the
zip, or logs. Missing key / provider error / low signal returns a
clean "unavailable" result — never a fake template suggestion.
"""
import base64
import json
import os
import re

import httpx

SAMPLE_CATEGORIES = [
    "Collectibles",
    "Sneakers",
    "Watches",
    "Fashion",
    "Electronics",
    "Home & Living",
    "Books",
]

RESERVED_CATEGORIES = {"for you", "trending", "live now"}
_CATEGORY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 &'/-]*$")
_FAKE_TITLES = {
    "featured product", "live auction pick", "buy now pick",
    "giveaway pick", "quality product", "product", "item",
}


def normalize_category(value) -> str | None:
    """Canonical display name, or None if not a usable category.

    Collapses whitespace and title-cases words, so " books ",
    "BOOKS" and "Books" dedupe to one category. Sample categories
    are suggestions only — any seller/AI name that passes the shape
    check is accepted (Books, Toys, Jewellery, Plants, ...).
    """
    if not isinstance(value, str):
        return None
    name = re.sub(r"\s+", " ", value).strip(" -/'")
    if len(name) < 2 or len(name) > 40:
        return None
    if name.lower() in RESERVED_CATEGORIES:
        return None
    if not _CATEGORY_RE.match(name):
        return None
    for sample in SAMPLE_CATEGORIES:
        if sample.lower() == name.lower():
            return sample
    return " ".join(
        word if word == "&" else word[:1].upper() + word[1:].lower()
        for word in name.split(" ")
    )


def category_key(name: str) -> str:
    return name.strip().lower()


def _prompt(existing_categories: list[str], context_title: str = "") -> str:
    known = ", ".join(dict.fromkeys([*SAMPLE_CATEGORIES, *existing_categories]))
    return (
        "You identify ONE product in a seller's listing photo for a live "
        "shopping app. Reply with ONLY a JSON object, no markdown:\n"
        '{"title": "...", "description": "...", "category": "...", '
        '"confidence": "high|medium|low", "basis": "..."}\n'
        "Rules:\n"
        "- Use ONLY facts visible in the photo. Never invent brand, author, "
        "size, model, condition, price, or contents you cannot see.\n"
        "- If it is a book: read the cover title and author exactly as "
        "printed if legible (title like '<Cover Title> by <Author>' or just "
        "the cover title), category 'Books'. If it is clearly a book but "
        "the cover text is not legible, title 'Book' and basis must say "
        "cover text is not legible.\n"
        "- Title: short buyer-facing name of the actual product (max 80 chars).\n"
        "- Description: 1-2 buyer-facing sentences about what is visible "
        "(type, colour, visible text/features). No placeholders, no "
        "brackets, no condition or shipping claims.\n"
        f"- Category: one short category name. Prefer one of: {known}. "
        "If none fits, propose a new short category (e.g. Toys, Jewellery, "
        "Plants) — sellers can add their own categories.\n"
        "- Basis: one short plain-words sentence saying what you saw.\n"
        "- If no product is clearly identifiable, confidence 'low', title '' "
        "and description ''.\n"
        + (
            "- Supplied page title (a fact from the seller's product "
            f"page, use it only if it matches the photo): {context_title!r}. "
            "Do not copy any other page text.\n"
            if context_title else ""
        )
    )


def _clean_text(value, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    text = re.sub(r"\s+", " ", value).strip()
    # Placeholder brackets from the old template must never reach buyers.
    text = re.sub(r"\[[^\]]*\]", "", text)
    return re.sub(r"\s+", " ", text).strip()[:limit].strip()


def parse_suggestion(raw) -> dict | None:
    """Validate/normalize a model reply; None = low signal."""
    if isinstance(raw, str):
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return None
        try:
            raw = json.loads(match.group(0))
        except (ValueError, TypeError):
            return None
    if not isinstance(raw, dict):
        return None
    title = _clean_text(raw.get("title"), 120)
    description = _clean_text(raw.get("description"), 600)
    category = normalize_category(raw.get("category")) or ""
    confidence = str(raw.get("confidence") or "").strip().lower()
    if confidence not in ("high", "medium", "low"):
        confidence = "medium"
    basis = _clean_text(raw.get("basis"), 200)
    if not title or title.lower() in _FAKE_TITLES:
        return None
    if confidence == "low" and not category:
        return None
    return {
        "available": True,
        "title": title,
        "description": description,
        "category": category,
        "confidence": confidence,
        "basis": basis or "identified from your photo",
        "source": "vision",
    }


async def call_gemini_vision(
    image_bytes: bytes,
    content_type: str,
    existing_categories: list[str],
    context_title: str = "",
) -> dict:
    """Ask Gemini to identify the product. Returns suggestion dict or
    {available: False, reason, message}. Never raises for provider
    problems and never logs the key or image."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {
            "available": False,
            "reason": "not_configured",
            "message": "AI identification is not set up yet. "
            "Type the title and description, or pick a category below.",
        }
    configured = os.getenv("GEMINI_MODEL", "").strip()
    # Model fallback ONLY when a model is not found (404): a renamed
    # or retired model must not kill identification. Quota (429) and
    # provider errors never retry another model.
    models = list(dict.fromkeys(
        [configured or "gemini-2.5-flash-lite",
         "gemini-2.5-flash-lite", "gemini-2.5-flash"]
    ))
    payload = {
        "contents": [{
            "parts": [
                {"text": _prompt(existing_categories, context_title)},
                {"inline_data": {
                    "mime_type": content_type,
                    "data": base64.b64encode(image_bytes).decode("ascii"),
                }},
            ],
        }],
        "generationConfig": {
            "temperature": 0.2,
            # 2.5 models think by default and thinking tokens count
            # against maxOutputTokens; without this the JSON answer
            # can be truncated/empty and parsing fails as low signal.
            "thinkingConfig": {"thinkingBudget": 0},
            "maxOutputTokens": 1024,
            "responseMimeType": "application/json",
        },
    }
    response = None
    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
            for model in models:
                url = (
                    "https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{model}:generateContent"
                )
                response = await client.post(
                    url, json=payload, headers={"x-goog-api-key": api_key},
                )
                if response.status_code != 404:
                    break
    except httpx.HTTPError:
        return _provider_error()
    if response is None:
        return _provider_error()
    if response.status_code == 429:
        return {
            "available": False,
            "reason": "rate_limited",
            "message": "AI identification hit its free limit for now. "
            "Type the details, or tap Retry in a little while.",
        }
    if response.status_code != 200:
        return _provider_error()
    try:
        data = response.json()
        parts = data["candidates"][0]["content"]["parts"]
        text = "".join(part.get("text", "") for part in parts)
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        return _provider_error()
    suggestion = parse_suggestion(text)
    if suggestion is None:
        return {
            "available": False,
            "reason": "low_signal",
            "message": "AI couldn't identify the product in this photo. "
            "Fill the frame with the product and tap Retry, "
            "or type the title and description.",
        }
    return suggestion


def _provider_error() -> dict:
    return {
        "available": False,
        "reason": "provider_error",
        "message": "AI identification is unavailable right now. Tap Retry, or "
        "type the title and description, or pick a category below.",
    }
