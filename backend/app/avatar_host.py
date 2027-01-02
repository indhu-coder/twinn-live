"""AI Avatar Host stage 1 (v1.0.21).

Seller's own photo presents the pinned product with a short spoken
script. Honest limits, by design:
- The photo is animated gently in the client (bob + speaking ring +
  captions). This is NOT lip-sync and never claims to be.
- The voice is the viewer's device text-to-speech, NOT a clone of
  the seller's voice. UI copy says "AI voice".
- No face recognition, no video publishing: the seller broadcasts a
  small JSON event; each buyer client renders + speaks locally.

Script: Gemini text (backend key only, same env as listing vision)
from supplied listing facts only. Gemini unavailable -> a clearly
labelled fact-based template from the same fields. Neither path may
invent discounts, shipping, condition, brand or contents.
"""
import json
import os
import re
import time

import httpx

VOICE_LANGS = ("en-IN", "hi-IN", "ta-IN", "ml-IN", "te-IN")
AVATAR_IDS = ("maya", "arjun", "zoya")
AVATAR_PROVIDERS = ("heygen", "did", "anam", "tavus")
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def clean_avatar_config(value) -> dict | None:
    """Validate a seller-created avatar config (colors + hair style).
    Returns None for anything malformed; never trusts raw input."""
    if not isinstance(value, dict):
        return None
    out = {}
    for key in ("skin", "skin_shade", "hair", "outfit", "accent", "lip"):
        color = value.get(key)
        if isinstance(color, str) and _HEX.match(color.strip()):
            out[key] = color.strip().lower()
    if len(out) < 3:
        return None
    style = value.get("hair_style")
    out["hair_style"] = style if style in ("long", "short", "bun") else "long"
    out["beard"] = value.get("beard") is True
    return out


def avatar_provider_status() -> dict:
    """Realistic lip-sync provider hook (later stage). No provider
    call is made; connected only when env names a known provider
    AND its key env is present in the backend (never in the app)."""
    provider = os.getenv("AVATAR_PROVIDER", "none").strip().lower()
    if provider not in AVATAR_PROVIDERS:
        return {"provider": "none", "connected": False}
    key_env = {
        "heygen": "HEYGEN_API_KEY",
        "did": "DID_API_KEY",
        "anam": "ANAM_API_KEY",
        "tavus": "TAVUS_API_KEY",
    }[provider]
    return {"provider": provider, "connected": bool(os.getenv(key_env, "").strip())}
AVATAR_STATE_TTL_SECONDS = 6 * 60 * 60


def avatar_state_key(show_id: str) -> str:
    return f"show:{show_id}:avatar_present"


def _clean(value, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    text = re.sub(r"\s+", " ", value).strip()
    text = re.sub(r"\[[^\]]*\]", "", text)
    return re.sub(r"\s+", " ", text).strip()[:limit].strip()


def _price_label(price, currency: str = "INR") -> str:
    try:
        amount = float(str(price).replace(",", "").replace("₹", "").strip())
    except (TypeError, ValueError):
        return ""
    if amount <= 0:
        return ""
    symbol = "₹" if (currency or "INR").upper() == "INR" else f"{currency} "
    text = f"{amount:,.0f}" if amount == int(amount) else f"{amount:,.2f}"
    return f"{symbol}{text}"


def template_script(item: dict) -> str:
    """Fact-based fallback pitch from supplied fields only."""
    title = _clean(item.get("title"), 120) or "this item"
    description = _clean(item.get("description"), 220)
    category = _clean(item.get("category"), 60)
    price = _price_label(item.get("price"), item.get("currency") or "INR")
    parts = [f"Hello everyone, welcome to the show. Next up is {title}."]
    if description:
        parts.append(description if description.endswith(".") else f"{description}.")
    elif category:
        parts.append(f"This is from our {category} collection.")
    if price:
        parts.append(f"Bidding starts at {price}.")
    parts.append("Place your bid now, and good luck!")
    return " ".join(parts)[:700]


def _prompt(item: dict, voice_lang: str) -> str:
    facts = {
        "title": _clean(item.get("title"), 120),
        "description": _clean(item.get("description"), 400),
        "category": _clean(item.get("category"), 60),
        "price": _price_label(item.get("price"), item.get("currency") or "INR"),
    }
    return (
        "Write a short spoken live-selling pitch (60-90 words) for an AI "
        "avatar host presenting ONE product in a live shopping app. "
        f"Speak in the language of locale {voice_lang}. Reply with ONLY "
        'a JSON object: {"script": "..."}\n'
        "Rules:\n"
        "- Use ONLY these supplied facts; invent nothing: "
        f"{json.dumps(facts, ensure_ascii=False)}\n"
        "- No discounts, offers, shipping, condition, brand, size or "
        "contents claims beyond the facts.\n"
        "- Warm greeting, name the product, one or two fact sentences, "
        "state the starting price if given, end with a bid call.\n"
        "- Plain spoken sentences, no emojis, no brackets, no markdown."
    )


def parse_script(raw) -> str | None:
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
    script = _clean(raw.get("script"), 700)
    return script if len(script) >= 20 else None


async def generate_avatar_script(item: dict, voice_lang: str = "en-IN") -> dict:
    """{script, source: ai|template, message?}. Never raises for
    provider problems; template fallback is labelled, not fake AI."""
    lang = voice_lang if voice_lang in VOICE_LANGS else "en-IN"
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {
            "script": template_script(item),
            "source": "template",
            "voice_lang": lang,
            "message": "AI script is not set up yet — this draft uses "
            "only your listing details. Edit it before presenting.",
        }
    configured = os.getenv("GEMINI_MODEL", "").strip()
    models = list(dict.fromkeys(
        [configured or "gemini-2.5-flash-lite",
         "gemini-2.5-flash-lite", "gemini-2.5-flash"]
    ))
    payload = {
        "contents": [{"parts": [{"text": _prompt(item, lang)}]}],
        "generationConfig": {
            "temperature": 0.4,
            "thinkingConfig": {"thinkingBudget": 0},
            "maxOutputTokens": 512,
            "responseMimeType": "application/json",
        },
    }
    response = None
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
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
        response = None
    script = None
    if response is not None and response.status_code == 200:
        try:
            parts = response.json()["candidates"][0]["content"]["parts"]
            script = parse_script("".join(p.get("text", "") for p in parts))
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            script = None
    if script:
        return {"script": script, "source": "ai", "voice_lang": lang}
    reason = (
        "AI script hit its free limit for now"
        if response is not None and response.status_code == 429
        else "AI script is unavailable right now"
    )
    return {
        "script": template_script(item),
        "source": "template",
        "voice_lang": lang,
        "message": f"{reason} — this draft uses only your listing "
        "details. Edit it before presenting.",
    }


def build_present_event(
    *, show_id: str, photo_url: str, script: str, voice_lang: str,
    item_id: str | None, seller_name: str = "",
    avatar_id: str = "maya", avatar_name: str = "",
    avatar_config: dict | None = None,
) -> dict:
    return {
        "type": "AVATAR_PRESENT",
        "show_id": show_id,
        "photo_url": photo_url,
        "avatar_id": avatar_id if avatar_id in AVATAR_IDS else "maya",
        "avatar_name": _clean(avatar_name, 30),
        "avatar_config": clean_avatar_config(avatar_config),
        "script": _clean(script, 700),
        "voice_lang": voice_lang if voice_lang in VOICE_LANGS else "en-IN",
        "item_id": item_id,
        "seller_name": _clean(seller_name, 80),
        "started_at": int(time.time() * 1000),
    }


async def store_and_broadcast_present(redis, channel: str, event: dict) -> None:
    await redis.set(
        avatar_state_key(event["show_id"]),
        json.dumps(event, separators=(",", ":")),
        ex=AVATAR_STATE_TTL_SECONDS,
    )
    await redis.publish(channel, json.dumps(event, separators=(",", ":")))


async def clear_and_broadcast_stop(redis, channel: str, show_id: str) -> None:
    await redis.delete(avatar_state_key(show_id))
    await redis.publish(
        channel,
        json.dumps(
            {"type": "AVATAR_STOP", "show_id": show_id},
            separators=(",", ":"),
        ),
    )


async def read_present_state(redis, show_id: str) -> dict | None:
    try:
        raw = await redis.get(avatar_state_key(show_id))
    except Exception:
        return None
    if not raw:
        return None
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "ignore")
    try:
        state = json.loads(raw)
    except (ValueError, TypeError):
        return None
    return state if isinstance(state, dict) and state.get("script") else None


# --- Avatar chat Q&A -------------------------------------------------
# While presenting, the seller may enable "Avatar answers chat".
# The seller client picks a question fairly (random among recent
# unanswered) and calls POST /api/shows/avatar-answer; the backend
# re-checks eligibility, grounds the answer ONLY in listing/show
# facts, broadcasts AVATAR_ANSWER to the whole room, and enforces a
# cooldown so the avatar never talks over bidding/winner moments.

AVATAR_ANSWER_COOLDOWN_SECONDS = 10
_ABUSE_WORDS = {
    "fuck", "shit", "bitch", "bastard", "asshole", "porn", "sex",
    "nude", "kill", "hate you", "stupid seller", "fraud", "scam",
    "cheat", "loot",
}
_SPAM_RE = re.compile(
    r"(https?://|www\.|whatsapp|telegram|t\.me|bit\.ly|free money|"
    r"earn money|dm me|call me|\+?\d[\d\s-]{8,}\d)",
    re.IGNORECASE,
)


def question_eligibility(text, *, is_seller: bool = False) -> tuple[bool, str]:
    """(eligible, skip_reason). Spam/abuse/too short/long skipped."""
    cleaned = _clean(text, 300)
    if is_seller:
        return False, "seller_own"
    if len(cleaned) < 4:
        return False, "too_short"
    if len(cleaned) > 240:
        return False, "too_long"
    lowered = cleaned.lower()
    if _SPAM_RE.search(cleaned):
        return False, "spam"
    if any(word in lowered for word in _ABUSE_WORDS):
        return False, "abuse"
    # Shouting / repeated-character spam.
    letters = [c for c in cleaned if c.isalpha()]
    if len(letters) >= 12 and sum(c.isupper() for c in letters) / len(letters) > 0.85:
        return False, "spam"
    if re.search(r"(.)\1{7,}", cleaned):
        return False, "spam"
    return True, ""


def template_answer(item: dict, question: str) -> str:
    title = _clean(item.get("title"), 120) or "this item"
    description = _clean(item.get("description"), 220)
    price = _price_label(item.get("price"), item.get("currency") or "INR")
    lowered = question.lower()
    # Details listings rarely carry: never guess from description.
    if any(w in lowered for w in (
        "size", "delivery", "deliver", "stock", "available quantity",
        "warranty", "material", "return", "refund", "cod",
        "cash on delivery", "when will", "how many days",
    )):
        return (
            "The seller hasn't added that detail in the listing, "
            "so please ask the seller in chat and they will confirm."
        )
    if any(w in lowered for w in ("price", "cost", "rate", "how much")) and price:
        return f"The starting price for {title} is {price}. Place your bid to join."
    if description and any(
        w in lowered for w in ("what", "detail", "about", "describe", "colour", "color")
    ):
        return f"About {title}: {description}"
    return (
        "The seller hasn't added that detail in the listing, "
        "so please ask the seller in chat and they will confirm."
    )


def _answer_prompt(item: dict, question: str, voice_lang: str) -> str:
    facts = {
        "title": _clean(item.get("title"), 120),
        "description": _clean(item.get("description"), 400),
        "category": _clean(item.get("category"), 60),
        "price": _price_label(item.get("price"), item.get("currency") or "INR"),
        "condition": _clean(item.get("condition"), 60),
        "shipping": _clean(item.get("shipping"), 120),
        "quantity": item.get("quantity"),
    }
    return (
        "You are an AI avatar host in a live shopping show answering ONE "
        "buyer chat question out loud, in 1-2 short spoken sentences, "
        f"in the language of locale {voice_lang}. Reply ONLY JSON: "
        '{"answer": "...", "known": true|false}\n'
        f"Listing facts (the ONLY facts you may use): "
        f"{json.dumps(facts, ensure_ascii=False)}\n"
        f"Buyer question: {question!r}\n"
        "Rules: answer only from the facts. If the answer is not in the "
        "facts (size, stock, delivery time, warranty, material, etc.), "
        'known=false and answer exactly: "The seller hasn\'t added that '
        'detail in the listing, so please ask the seller in chat and '
        'they will confirm." Never invent discounts, shipping, '
        "condition or contents. No emojis or markdown."
    )


def parse_answer(raw) -> tuple[str, bool] | None:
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
    answer = _clean(raw.get("answer"), 400)
    if len(answer) < 8:
        return None
    return answer, raw.get("known") is True


async def generate_avatar_answer(
    item: dict, question: str, voice_lang: str = "en-IN"
) -> dict:
    lang = voice_lang if voice_lang in VOICE_LANGS else "en-IN"
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {"answer": template_answer(item, question),
                "source": "template", "known": False, "voice_lang": lang}
    configured = os.getenv("GEMINI_MODEL", "").strip()
    models = list(dict.fromkeys(
        [configured or "gemini-2.5-flash-lite",
         "gemini-2.5-flash-lite", "gemini-2.5-flash"]
    ))
    payload = {
        "contents": [{"parts": [{"text": _answer_prompt(item, question, lang)}]}],
        "generationConfig": {
            "temperature": 0.2,
            "thinkingConfig": {"thinkingBudget": 0},
            "maxOutputTokens": 384,
            "responseMimeType": "application/json",
        },
    }
    response = None
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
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
        response = None
    parsed = None
    if response is not None and response.status_code == 200:
        try:
            parts = response.json()["candidates"][0]["content"]["parts"]
            parsed = parse_answer("".join(p.get("text", "") for p in parts))
        except (ValueError, KeyError, IndexError, TypeError, AttributeError):
            parsed = None
    if parsed:
        answer, known = parsed
        return {"answer": answer, "source": "ai", "known": known,
                "voice_lang": lang}
    return {"answer": template_answer(item, question),
            "source": "template", "known": False, "voice_lang": lang}


def avatar_answer_key(show_id: str) -> str:
    return f"show:{show_id}:avatar_last_answer"


def avatar_cooldown_key(show_id: str) -> str:
    return f"show:{show_id}:avatar_answer_cooldown"


async def broadcast_avatar_answer(redis, channel: str, event: dict) -> None:
    await redis.set(
        avatar_answer_key(event["show_id"]),
        json.dumps(event, separators=(",", ":")),
        ex=AVATAR_STATE_TTL_SECONDS,
    )
    await redis.publish(channel, json.dumps(event, separators=(",", ":")))


async def read_last_answer(redis, show_id: str) -> dict | None:
    try:
        raw = await redis.get(avatar_answer_key(show_id))
    except Exception:
        return None
    if not raw:
        return None
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "ignore")
    try:
        state = json.loads(raw)
    except (ValueError, TypeError):
        return None
    return state if isinstance(state, dict) and state.get("answer") else None
