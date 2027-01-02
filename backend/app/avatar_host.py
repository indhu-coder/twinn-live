"""AI Avatar Host: REAL photoreal avatar via Anam (v1.0.24).

The seller's own photo becomes a photoreal Anam avatar (one-shot
custom avatar, cara-4.1-express) or a stock Anam avatar hosts.
ANAM_API_KEY lives ONLY in the backend (Railway env), never in the
client or chat: the backend mints short-lived Anam session tokens
(POST https://api.anam.ai/v1/auth/session-token) and each viewer
browser streams its own Anam session with the JS SDK, speaking the
script / chat answers synced over the existing show websocket
(client brain: llmId CUSTOMER_CLIENT_V1, so Anam's LLM never
invents product facts; our Gemini/template text is what is spoken).

Free-plan truth (anam.ai/pricing, checked 2027-01-02): 30 min/month,
3-minute sessions, 1 simultaneous session, watermark,
non-commercial. So on Free exactly one viewer (or the seller
preview) streams at a time; everyone else sees captions. A slot
claim in Redis enforces the concurrency cap so minutes are not
burned by duplicate sessions. Starter is $12/month (50 min,
5-minute sessions, commercial use).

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
ANAM_API_BASE = os.getenv("ANAM_API_BASE", "https://api.anam.ai").rstrip("/")
ANAM_MODEL = "cara-4.1-express"
# Stock real avatar/voice from Anam's own docs examples (Liv face,
# Cara voice) so a seller can present before creating their own.
ANAM_DEFAULT_AVATAR_ID = os.getenv(
    "ANAM_DEFAULT_AVATAR_ID", "071b0286-4cce-4808-bee2-e642f1062de3"
)
ANAM_DEFAULT_VOICE_ID = os.getenv(
    "ANAM_DEFAULT_VOICE_ID", "6bfbe25a-979d-40f3-a92b-5394170af54b"
)
_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{7,63}$")


class AnamError(Exception):
    """Anam call failed; detail is safe to show the seller."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def anam_api_key() -> str:
    return os.getenv("ANAM_API_KEY", "").strip()


def anam_max_session_seconds() -> int:
    try:
        value = int(os.getenv("ANAM_MAX_SESSION_SECONDS", "180"))
    except ValueError:
        value = 180
    return max(60, min(7200, value))


def anam_max_concurrent() -> int:
    try:
        value = int(os.getenv("ANAM_MAX_CONCURRENT_SESSIONS", "1"))
    except ValueError:
        value = 1
    return max(1, min(20, value))


def avatar_provider_status() -> dict:
    connected = bool(anam_api_key())
    return {
        "provider": "anam",
        "connected": connected,
        "setup_pending": not connected,
        "model": ANAM_MODEL,
        "max_session_seconds": anam_max_session_seconds(),
        "max_concurrent_sessions": anam_max_concurrent(),
        "limits": (
            "Anam Free: 30 minutes/month, 3-minute sessions, "
            "1 session at a time, watermark, non-commercial. "
            "Starter $12/month: 50 minutes, 5-minute sessions, "
            "commercial use."
        ),
        "setup": (
            None if connected else
            "Add ANAM_API_KEY in Railway (backend only, never in "
            "chat or the app) to enable the real avatar."
        ),
    }


def clean_anam_config(value) -> dict:
    """Validate saved Anam ids; never trusts raw input."""
    out = {
        "anam_avatar_id": "",
        "anam_voice_id": "",
        "anam_persona_id": "",
        "avatar_name": "",
        "avatar_image_url": "",
    }
    if not isinstance(value, dict):
        return out
    for key in ("anam_avatar_id", "anam_voice_id", "anam_persona_id"):
        raw = value.get(key)
        if isinstance(raw, str) and _ID_RE.match(raw.strip()):
            out[key] = raw.strip()
    name = value.get("avatar_name")
    if isinstance(name, str):
        out["avatar_name"] = re.sub(r"\s+", " ", name).strip()[:50]
    image = value.get("avatar_image_url")
    if isinstance(image, str) and image.startswith("https://"):
        out["avatar_image_url"] = image.strip()[:1000]
    return out


def anam_persona_config(saved: dict, name: str = "") -> dict:
    """Persona config for a session token. Client brain
    (CUSTOMER_CLIENT_V1): Anam renders face+voice only; the text
    spoken comes from ShopOn's grounded script/answers."""
    saved = clean_anam_config(saved)
    cap = anam_max_session_seconds()
    if saved["anam_persona_id"] and not saved["anam_avatar_id"]:
        return {
            "personaId": saved["anam_persona_id"],
            "skipGreeting": True,
            "maxSessionLengthSeconds": cap,
        }
    return {
        "name": (name or saved["avatar_name"] or "ShopOn host")[:50],
        "avatarId": saved["anam_avatar_id"] or ANAM_DEFAULT_AVATAR_ID,
        "avatarModel": ANAM_MODEL,
        "voiceId": saved["anam_voice_id"] or ANAM_DEFAULT_VOICE_ID,
        "llmId": "CUSTOMER_CLIENT_V1",
        "skipGreeting": True,
        "maxSessionLengthSeconds": cap,
    }


async def _anam_request(method: str, path: str, **kwargs):
    key = anam_api_key()
    if not key:
        raise AnamError(
            409,
            "Real avatar setup pending: add ANAM_API_KEY in "
            "Railway (backend only) first.",
        )
    headers = {"Authorization": f"Bearer {key}"}
    headers.update(kwargs.pop("headers", {}))
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.request(
                method, f"{ANAM_API_BASE}{path}",
                headers=headers, **kwargs,
            )
    except httpx.HTTPError:
        raise AnamError(502, "Anam could not be reached. Try again.")
    if response.status_code >= 400:
        detail = ""
        try:
            body = response.json()
            detail = str(
                body.get("message") or body.get("error") or ""
            )[:240]
        except Exception:
            detail = ""
        if response.status_code in (401, 403):
            detail = detail or "Anam rejected the API key in Railway."
        elif response.status_code == 429:
            detail = detail or (
                "Anam limit reached (Free: 30 min/month, "
                "3-minute sessions, 1 at a time)."
            )
        raise AnamError(
            502 if response.status_code >= 500 else 422,
            detail or f"Anam request failed ({response.status_code}).",
        )
    try:
        return response.json()
    except Exception:
        raise AnamError(502, "Anam returned an unreadable response.")


async def anam_session_token(saved: dict, name: str = "") -> dict:
    """Mint a one-session token server-side; key never leaves here."""
    data = await _anam_request(
        "POST", "/v1/auth/session-token",
        json={
            "maxSessions": 1,
            "expiresInSeconds": 600,
            "personaConfig": anam_persona_config(saved, name),
        },
    )
    token = data.get("sessionToken") if isinstance(data, dict) else None
    if not token:
        raise AnamError(502, "Anam did not return a session token.")
    return {
        "session_token": token,
        "max_session_seconds": anam_max_session_seconds(),
        "model": ANAM_MODEL,
    }


async def anam_list_avatars() -> list:
    data = await _anam_request(
        "GET", "/v1/avatars",
        params={"perPage": 50, "renderStyle": "realistic"},
    )
    rows = data.get("data") if isinstance(data, dict) else []
    out = []
    for row in rows or []:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        out.append({
            "id": str(row["id"]),
            "display_name": str(row.get("displayName") or "Avatar")[:80],
            "image_url": row.get("portraitImageUrl") or row.get("imageUrl") or "",
            "available_versions": row.get("availableVersions") or [],
        })
    return out


async def anam_list_voices() -> list:
    data = await _anam_request(
        "GET", "/v1/voices", params={"perPage": 50},
    )
    rows = data.get("data") if isinstance(data, dict) else []
    out = []
    for row in rows or []:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        out.append({
            "id": str(row["id"]),
            "display_name": str(
                row.get("displayName") or row.get("name") or "Voice"
            )[:80],
            "description": str(row.get("description") or "")[:160],
        })
    return out


async def anam_create_avatar(
    display_name: str, image_bytes: bytes, mime: str,
) -> dict:
    """One-shot photoreal avatar from the seller's own photo:
    POST /v1/avatars multipart imageFile + displayName."""
    ext = {"image/jpeg": "jpg", "image/png": "png",
           "image/webp": "webp"}.get(mime, "jpg")
    data = await _anam_request(
        "POST", "/v1/avatars",
        data={
            "displayName": display_name[:50],
            "avatarModel": ANAM_MODEL,
        },
        files={"imageFile": (f"avatar.{ext}", image_bytes, mime)},
    )
    if not isinstance(data, dict) or not data.get("id"):
        raise AnamError(502, "Anam did not return the new avatar.")
    return {
        "id": str(data["id"]),
        "display_name": str(data.get("displayName") or display_name)[:80],
        "image_url": (
            data.get("portraitImageUrl") or data.get("imageUrl") or ""
        ),
        "available_versions": data.get("availableVersions") or [],
    }


async def claim_anam_slot(redis, scope: str, user_id: str):
    """Concurrency guard so Free minutes are not burned twice.
    Returns the slot key, or None when every slot is in use."""
    ttl = anam_max_session_seconds() + 45
    for index in range(anam_max_concurrent()):
        key = f"anam:slot:{scope}:{index}"
        existing = await redis.get(key)
        if isinstance(existing, bytes):
            existing = existing.decode("utf-8", "ignore")
        if existing == user_id:
            await redis.expire(key, ttl)
            return key
        if existing is None:
            if await redis.set(key, user_id, nx=True, ex=ttl):
                return key
    return None


async def release_anam_slot(redis, scope: str, user_id: str) -> None:
    for index in range(anam_max_concurrent()):
        key = f"anam:slot:{scope}:{index}"
        existing = await redis.get(key)
        if isinstance(existing, bytes):
            existing = existing.decode("utf-8", "ignore")
        if existing == user_id:
            await redis.delete(key)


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


def _natural_colour(raw: str) -> str:
    """'White|Bright Crimson|Mystic Dates' -> natural spoken form,
    only when every part reads like a colour name."""
    parts = [p.strip() for p in raw.split("|") if p.strip()]
    if not parts or len(parts) > 4:
        return ""
    for part in parts:
        if len(part.split()) > 3 or not re.fullmatch(
            r"[A-Za-z][A-Za-z \-]*", part
        ):
            return ""
    lowered = [p.lower() for p in parts]
    if len(lowered) == 1:
        return lowered[0]
    accents = " and ".join(lowered[1:])
    return f"{lowered[0]} with {accents} accents"


def clean_description_for_speech(description, title: str = "") -> str:
    """Strip listing meta that must never be spoken: repeated
    title, 'Colour shown: A|B', 'Style: none', page price,
    'check and edit details before listing'."""
    text = _clean(description, 420)
    if not text:
        return ""
    text = re.sub(
        r"\bpage price\b[^.]*\.", " ", text, flags=re.IGNORECASE
    )
    text = re.sub(
        r"[^.]*\bcheck and edit\b[^.]*\.", " ", text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bstyle\s*:\s*none\b\s*\.", " ", text,
        flags=re.IGNORECASE,
    )

    def _colour(match):
        natural = _natural_colour(match.group(1))
        return f"It comes in {natural}. " if natural else " "

    text = re.sub(
        r"\bcolou?r shown\s*:\s*([^.]+)\.", _colour, text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bstyle\s*:\s*([^.|]{2,40})\.", r"\1 style.", text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"\s+", " ", text).strip()
    # Drop a leading repeated title (whole sentence or prefix).
    if title:
        pattern = re.compile(
            r"^" + re.escape(title.strip()) + r"\s*[.\-—:]?\s*",
            re.IGNORECASE,
        )
        text = pattern.sub("", text).strip()
    # Dedupe identical sentences, keep order.
    seen = set()
    kept = []
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        norm = re.sub(r"[^a-z0-9 ]", "", sentence.lower()).strip()
        if not norm or norm in seen:
            continue
        seen.add(norm)
        kept.append(sentence.strip())
    return " ".join(kept).strip()


def clean_spoken_script(script, title: str = "",
                        price_label: str = "") -> str:
    """Final guard for any script (template, Gemini or seller
    typed): no meta lines, no repeated title sentence, and no
    second/different price next to the listing price."""
    text = _clean(script, 700)
    if not text:
        return ""
    text = re.sub(
        r"[^.]*\bpage price\b[^.]*\.", " ", text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"[^.]*\bcheck and edit\b[^.]*\.", " ", text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bstyle\s*:\s*none\b\s*\.", " ", text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\bcolou?r shown\s*:\s*([^.]+)\.",
        lambda m: (
            f"It comes in {_natural_colour(m.group(1))}. "
            if _natural_colour(m.group(1)) else " "
        ),
        text, flags=re.IGNORECASE,
    )
    title_norm = re.sub(
        r"[^a-z0-9 ]", "", (title or "").lower()
    ).strip()
    seen = set()
    kept = []
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        sentence = sentence.strip()
        norm = re.sub(r"[^a-z0-9 ]", "", sentence.lower()).strip()
        if not norm or norm in seen:
            continue
        if title_norm and norm == title_norm and kept:
            continue  # title already named in the pitch
        if price_label:
            prices = re.findall(r"₹\s*[\d,]+(?:\.\d+)?", sentence)
            if prices and all(
                p.replace(" ", "") != price_label.replace(" ", "")
                for p in prices
            ):
                continue  # a different (page) price: never spoken
        seen.add(norm)
        kept.append(sentence)
    return re.sub(r"\s+", " ", " ".join(kept)).strip()[:700]


def template_script(item: dict) -> str:
    """Fact-based fallback pitch from supplied fields only."""
    title = _clean(item.get("title"), 120) or "this item"
    description = clean_description_for_speech(
        item.get("description"), title
    )[:240]
    category = _clean(item.get("category"), 60)
    price = _price_label(item.get("price"), item.get("currency") or "INR")
    parts = [f"Hello everyone, welcome to the show. Next up is {title}."]
    if description:
        parts.append(
            description if description.endswith(".")
            else f"{description}."
        )
    elif category:
        parts.append(f"This is from our {category} collection.")
    if price:
        parts.append(f"Bidding starts at {price}.")
    parts.append("Place your bid now, and good luck!")
    return clean_spoken_script(" ".join(parts), title, price)[:700]


def _prompt(item: dict, voice_lang: str) -> str:
    facts = {
        "title": _clean(item.get("title"), 120),
        "description": clean_description_for_speech(
            item.get("description"), _clean(item.get("title"), 120)
        ),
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
        "- Warm greeting, name the product ONCE, one or two fact "
        "sentences, state the starting price once if given, end "
        "with a bid call.\n"
        "- Never speak listing meta: no 'Style: none', no 'Colour "
        "shown:' pipe lists, no page price, no 'check and edit'. "
        "Say colours naturally, e.g. 'white with bright crimson "
        "accents'. Only ONE price: the supplied starting price.\n"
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
        script = clean_spoken_script(
            script, _clean(item.get("title"), 120),
            _price_label(item.get("price"),
                         item.get("currency") or "INR"),
        )
        if len(script) >= 20:
            return {"script": script, "source": "ai",
                    "voice_lang": lang}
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
    *, show_id: str, script: str, voice_lang: str,
    item_id: str | None, seller_name: str = "",
    avatar_name: str = "", anam_config: dict | None = None,
    title: str = "", price_label: str = "",
) -> dict:
    saved = clean_anam_config(anam_config)
    return {
        "type": "AVATAR_PRESENT",
        "show_id": show_id,
        "provider": "anam",
        "anam_avatar_id": saved["anam_avatar_id"],
        "anam_voice_id": saved["anam_voice_id"],
        "anam_persona_id": saved["anam_persona_id"],
        "avatar_name": _clean(avatar_name or saved["avatar_name"], 50),
        "avatar_image_url": saved["avatar_image_url"],
        "script": clean_spoken_script(script, title, price_label),
        "voice_lang": voice_lang if voice_lang in VOICE_LANGS else "en-IN",
        "item_id": item_id,
        "seller_name": _clean(seller_name, 80),
        "max_session_seconds": anam_max_session_seconds(),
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
    description = clean_description_for_speech(
        item.get("description"), title
    )[:240]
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
        "description": clean_description_for_speech(
            item.get("description"), _clean(item.get("title"), 120)
        ),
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
    answer = clean_spoken_script(_clean(raw.get("answer"), 400))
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
