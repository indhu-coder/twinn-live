"""Product URL import (v1.0.15, metadata fallback v1.0.16):
safely fetch a seller-supplied product page (or direct image
URL), extract the main image + title/price metadata, and hand
the image to Gemini vision. If Gemini is unavailable, title /
description / category are built from the page metadata facts
so the seller never gets an image-only import.

SSRF guards: http/https only, no credentials in URL, standard
ports only, host must resolve exclusively to public IPs, every
redirect revalidated (max 3), timeouts, HTML/image size caps,
content-type + magic-byte checks. Only metadata (og:/twitter:/
JSON-LD title, image, price) is read from a page — long page
descriptions are never copied; the description is generated
from the image + supplied title facts.
"""
import asyncio
import html as html_lib
import ipaddress
import json
import re
import socket
from urllib.parse import urljoin, urlparse

import httpx

from app.listing_suggest import call_gemini_vision, normalize_category

HTML_MAX_BYTES = 2 * 1024 * 1024
IMAGE_MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 3
FETCH_TIMEOUT = 15.0
_USER_AGENT = (
    "Mozilla/5.0 (compatible; ShopOnListingImport/1.0; "
    "+https://twinn-live.netlify.app)"
)
_IMAGE_TYPES = {
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/gif": (b"GIF87a", b"GIF89a"),
    "image/webp": (b"RIFF",),
}


class ImportUrlError(Exception):
    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.message = message


def _invalid(message: str) -> ImportUrlError:
    return ImportUrlError("invalid_url", message)


def validate_url_shape(url: str) -> str:
    """Scheme/host/port shape checks (no DNS). Returns cleaned URL."""
    if not isinstance(url, str):
        raise _invalid("Paste a product page link starting with https://")
    cleaned = url.strip()
    if not cleaned or len(cleaned) > 2048 or any(c.isspace() for c in cleaned):
        raise _invalid("Paste a product page link starting with https://")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https"):
        raise _invalid("Link must start with http:// or https://")
    if parsed.username or parsed.password:
        raise _invalid("Links with a username/password are not accepted")
    host = (parsed.hostname or "").lower()
    if not host or host in ("localhost",) or host.endswith(".local"):
        raise ImportUrlError(
            "blocked_url", "That link points to a private address and cannot be imported",
        )
    try:
        port = parsed.port
    except ValueError:
        raise _invalid("That link has an invalid port")
    if port is not None and port not in (80, 443):
        raise ImportUrlError(
            "blocked_url", "Only standard web links (port 80/443) can be imported",
        )
    return cleaned


async def _assert_public_host(host: str) -> None:
    """Resolve host; every address must be a public IP."""
    # Literal IP hosts skip DNS but get the same check.
    try:
        literal = ipaddress.ip_address(host)
        addresses = [literal]
    except ValueError:
        try:
            infos = await asyncio.to_thread(
                socket.getaddrinfo, host, None, proto=socket.IPPROTO_TCP,
            )
        except (socket.gaierror, UnicodeError, OSError):
            raise ImportUrlError(
                "fetch_failed",
                "Could not reach that site. Check the link, or add the "
                "photo and details manually.",
            )
        addresses = []
        for info in infos:
            try:
                addresses.append(ipaddress.ip_address(info[4][0]))
            except ValueError:
                continue
    if not addresses or any(not ip.is_global for ip in addresses):
        raise ImportUrlError(
            "blocked_url",
            "That link points to a private address and cannot be imported",
        )


async def _fetch(url: str, max_bytes: int) -> tuple[str, str, bytes]:
    """GET with SSRF revalidation on every redirect hop.

    Returns (final_url, content_type, body)."""
    current = validate_url_shape(url)
    async with httpx.AsyncClient(
        timeout=FETCH_TIMEOUT, follow_redirects=False,
    ) as client:
        for _ in range(MAX_REDIRECTS + 1):
            await _assert_public_host(urlparse(current).hostname or "")
            try:
                async with client.stream(
                    "GET", current,
                    headers={
                        "User-Agent": _USER_AGENT,
                        "Accept": "text/html,image/*;q=0.9,*/*;q=0.5",
                    },
                ) as response:
                    if response.status_code in (301, 302, 303, 307, 308):
                        location = response.headers.get("location", "")
                        if not location:
                            break
                        current = validate_url_shape(urljoin(current, location))
                        continue
                    if response.status_code in (401, 403, 429):
                        raise ImportUrlError(
                            "site_blocked",
                            "That site blocked the import. Copy the product "
                            "photo address instead, or add the photo and "
                            "details manually.",
                        )
                    if response.status_code != 200:
                        raise ImportUrlError(
                            "fetch_failed",
                            f"That page could not be loaded (HTTP "
                            f"{response.status_code}). Check the link, or "
                            "add the photo and details manually.",
                        )
                    content_type = (
                        response.headers.get("content-type", "")
                        .split(";")[0].strip().lower()
                    )
                    body = bytearray()
                    async for chunk in response.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > max_bytes:
                            raise ImportUrlError(
                                "too_large",
                                "That page or image is too large to import. "
                                "Add the photo manually instead.",
                            )
                    return current, content_type, bytes(body)
            except httpx.HTTPError:
                raise ImportUrlError(
                    "fetch_failed",
                    "Could not reach that site. It may block imports — "
                    "add the photo and details manually.",
                )
    raise ImportUrlError(
        "fetch_failed",
        "That link redirected too many times. Add the photo and "
        "details manually.",
    )


def _image_type_ok(content_type: str, data: bytes) -> str | None:
    magics = _IMAGE_TYPES.get(content_type)
    if magics is None:
        # Some CDNs serve octet-stream; sniff the magic bytes.
        for candidate, candidate_magics in _IMAGE_TYPES.items():
            if any(data.startswith(m) for m in candidate_magics):
                content_type, magics = candidate, candidate_magics
                break
        else:
            return None
    if not any(data.startswith(m) for m in magics):
        return None
    if content_type == "image/webp" and data[8:12] != b"WEBP":
        return None
    return content_type


_META_RE = re.compile(
    r"<meta\s+[^>]*?(?:property|name)\s*=\s*[\"']([^\"']+)[\"'][^>]*?"
    r"content\s*=\s*[\"']([^\"']*)[\"']",
    re.IGNORECASE,
)
_META_RE_REVERSED = re.compile(
    r"<meta\s+[^>]*?content\s*=\s*[\"']([^\"']*)[\"'][^>]*?"
    r"(?:property|name)\s*=\s*[\"']([^\"']+)[\"']",
    re.IGNORECASE,
)
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_JSONLD_RE = re.compile(
    r"<script[^>]*type\s*=\s*[\"']application/ld\+json[\"'][^>]*>(.*?)</script>",
    re.IGNORECASE | re.DOTALL,
)


def _clean(value, limit: int = 200) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", html_lib.unescape(value)).strip()[:limit].strip()


def _price_value(value) -> str:
    if isinstance(value, (int, float)) and value > 0:
        return f"{value:.2f}".rstrip("0").rstrip(".")
    if isinstance(value, str):
        digits = re.sub(r"[^0-9.]", "", value.replace(",", ""))
        try:
            amount = float(digits)
        except ValueError:
            return ""
        if amount > 0:
            return f"{amount:.2f}".rstrip("0").rstrip(".")
    return ""


_SITE_SUFFIX_RE = re.compile(
    r"\s*[|\-–—]\s*[^|\-–—]{2,40}$"
)


def clean_page_title(title: str) -> str:
    """'Buy Nike Domain 3 Low Cricket Shoes Online | Nike India'
    -> 'Nike Domain 3 Low Cricket Shoes'. Only obvious shop
    wrapping is stripped; the product name itself is untouched."""
    cleaned = _clean(title, 200)
    if not cleaned:
        return ""
    # Drop a trailing site suffix after | or - when what remains
    # still looks like a product name (2+ words).
    for _ in range(2):
        match = _SITE_SUFFIX_RE.search(cleaned)
        if not match:
            break
        head = cleaned[: match.start()].strip()
        if len(head.split()) < 2:
            break
        cleaned = head
    cleaned = re.sub(r"^buy\s+", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(
        r"\s+online(?:\s+in\s+india)?$", "", cleaned, flags=re.IGNORECASE,
    )
    cleaned = cleaned.strip(" -|")
    return cleaned[:120].strip()


# Keyword -> category, mirroring the app's recommendation rules.
# Order matters: concrete product nouns beat generic ones, so
# cricket shoes are Sneakers, not Fashion/Collectibles.
_CATEGORY_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("Sneakers", ("sneaker", "running shoe", "cricket shoe", "shoe",
                  "shoes", "jordan", "nike", "adidas", "puma",
                  "reebok", "new balance", "yeezy", "trainer",
                  "footwear", "slides", "sandals")),
    ("Watches", ("watch", "chronograph", "rolex", "seiko", "casio",
                 "g-shock", "gshock", "omega", "smartwatch",
                 "wristwatch")),
    ("Books", ("book", "novel", "paperback", "hardcover",
               "textbook", "storybook", "comic book", "manga",
               "poetry")),
    ("Toys", ("toy", "plush", "doll", "board game", "puzzle",
              "rc car")),
    ("Jewellery", ("jewellery", "jewelry", "necklace", "earring",
                   "bangle", "bracelet", "gold chain",
                   "silver ring")),
    ("Plants", ("plant", "sapling", "seedling", "succulent",
                "bonsai")),
    ("Electronics", ("headphone", "earbud", "camera", "console",
                     "phone", "mobile", "iphone", "android",
                     "laptop", "tablet", "ipad", "gadget",
                     "speaker", "keyboard", "mouse", "monitor",
                     "drone", "charger", "power bank", "smart tv",
                     "television", "playstation", "xbox",
                     "nintendo")),
    ("Fashion", ("handbag", "leather bag", "tote", "backpack",
                 "wallet", "dress", "jacket", "saree", "kurta",
                 "shirt", "t-shirt", "tshirt", "jeans", "hoodie",
                 "sunglasses", "perfume", "makeup", "lipstick",
                 "skincare")),
    ("Home & Living", ("kitchen", "lamp", "furniture", "decor",
                       "sofa", "chair", "table", "bedsheet",
                       "curtain", "cushion", "cookware", "mixer",
                       "air fryer", "candle", "vase", "dining")),
    ("Collectibles", ("collectible", "trading card", "pokemon",
                      "coin", "stamp", "action figure", "figure",
                      "vintage", "signed", "memorabilia",
                      "antique", "limited edition", "hot wheels",
                      "lego", "vinyl")),
]


def category_from_text(text: str, existing_categories: list[str]) -> str:
    haystack = f" {text.lower()} "
    # Seller's own categories win when the title names them.
    for existing in existing_categories or []:
        name = normalize_category(existing)
        if name and name.lower() in haystack:
            return name
    for category, keywords in _CATEGORY_RULES:
        if any(keyword in haystack for keyword in keywords):
            return category
    return ""


def _format_price(price: str, currency: str) -> str:
    try:
        amount = float(price)
    except (TypeError, ValueError):
        return ""
    if amount <= 0:
        return ""
    whole = int(amount)
    if amount == whole:
        digits = str(whole)
        if currency == "INR" and len(digits) > 3:
            # Indian grouping: 13995 -> 13,995; 100000 -> 1,00,000
            head, tail = digits[:-3], digits[-3:]
            parts = []
            while len(head) > 2:
                parts.insert(0, head[-2:])
                head = head[:-2]
            if head:
                parts.insert(0, head)
            digits = ",".join([*parts, tail])
        elif len(digits) > 3:
            digits = f"{whole:,}"
        text = digits
    else:
        text = f"{amount:,.2f}"
    symbol = "₹" if currency in ("INR", "") else f"{currency} "
    return f"{symbol}{text}"


_AI_UNAVAILABLE_MESSAGES = {
    "not_configured": "AI identification is not set up, so the "
                      "details below came from the product page.",
    "rate_limited": "AI identification hit its free limit, so "
                    "the details below came from the product page.",
    "low_signal": "AI could not clearly identify the photo, so "
                  "the details below came from the product page.",
    "provider_error": "AI identification is unavailable right "
                      "now, so the details below came from the "
                      "product page.",
}


def metadata_suggestion(
    metadata: dict, existing_categories: list[str], ai_reason: str = "",
) -> dict | None:
    """Title/description/category from page metadata facts only.

    Description is written here from supplied facts (clean title,
    brand, colour, style, page price) — page description text is
    never copied, and size/condition/material are never invented.
    """
    title = clean_page_title(metadata.get("page_title", ""))
    if not title:
        return None
    brand = _clean(metadata.get("brand", ""), 60)
    colour = _clean(metadata.get("colour", ""), 80)
    style = _clean(metadata.get("style", ""), 40)
    price_text = _format_price(
        metadata.get("suggested_price", ""),
        metadata.get("currency", ""),
    )
    category = normalize_category(metadata.get("category", "")) or ""
    if not category:
        category = category_from_text(
            f"{title} {brand}", existing_categories,
        )
    sentences = [f"{title}."]
    facts = []
    if brand and brand.lower() not in title.lower():
        facts.append(f"Brand: {brand}")
    if colour:
        facts.append(f"Colour shown: {colour}")
    if style:
        facts.append(f"Style: {style}")
    if facts:
        sentences.append(". ".join(facts) + ".")
    if price_text:
        sentences.append(
            f"Page price {price_text} — check and edit the "
            "details before listing."
        )
    else:
        sentences.append(
            "Details imported from the product page — check and "
            "edit before listing."
        )
    return {
        "available": True,
        "title": title,
        "description": " ".join(sentences)[:600],
        "category": category,
        "confidence": "medium",
        "basis": "Details from product page — edit before listing",
        "source": "page",
        "reason": ai_reason,
        "ai_reason": ai_reason,
        "message": _AI_UNAVAILABLE_MESSAGES.get(
            ai_reason,
            "Details below came from the product page.",
        ) if ai_reason else "",
    }


_FILENAME_STOP = {
    "img", "image", "photo", "pic", "picture", "dsc", "pxl",
    "screenshot", "whatsapp", "download", "file", "copy",
    "final", "new", "jpg", "jpeg", "png", "webp", "heic",
    "the", "a", "an", "of", "for", "my", "item", "wa", "dcim",
    "mvimg", "cdn", "media", "upload", "uploads",
}


def title_from_image_url(image_url: str) -> str:
    """Meaningful filename -> title; hash/camera names -> ''."""
    base = urlparse(image_url).path.rsplit("/", 1)[-1]
    base = re.sub(r"\.[a-z0-9]+$", "", base, flags=re.IGNORECASE)
    words = []
    for word in re.split(r"[^A-Za-z]+", base):
        lowered = word.lower()
        if len(word) < 3 or lowered in _FILENAME_STOP:
            continue
        # Hash-like segments (long hex with digits) are not names.
        if len(word) >= 8 and re.fullmatch(r"[0-9a-fA-F]+", word) \
                and any(c.isdigit() for c in word):
            continue
        words.append(word)
    if not words:
        return ""
    return " ".join(
        w[:1].upper() + w[1:].lower() for w in words[:7]
    )[:120]


def _brand_name(value) -> str:
    if isinstance(value, dict):
        value = value.get("name")
    return _clean(value, 60) if isinstance(value, str) else ""


def extract_page_metadata(page_html: str) -> dict:
    """og:/twitter:/JSON-LD image, title, brand, colour, style,
    price — metadata facts only, never page description text."""
    meta: dict[str, str] = {}
    for key, value in _META_RE.findall(page_html):
        meta.setdefault(key.strip().lower(), value)
    for value, key in _META_RE_REVERSED.findall(page_html):
        meta.setdefault(key.strip().lower(), value)
    image = (
        meta.get("og:image:secure_url") or meta.get("og:image")
        or meta.get("twitter:image") or meta.get("twitter:image:src") or ""
    )
    title = meta.get("og:title") or meta.get("twitter:title") or ""
    if not title:
        match = _TITLE_RE.search(page_html)
        title = match.group(1) if match else ""
    price = _price_value(
        meta.get("product:price:amount") or meta.get("og:price:amount") or ""
    )
    currency = _clean(
        meta.get("product:price:currency") or meta.get("og:price:currency") or "",
        8,
    ).upper()
    brand = _clean(
        meta.get("product:brand") or meta.get("og:brand") or "", 60,
    )
    colour = _clean(
        meta.get("product:color") or meta.get("product:colour") or "", 80,
    )
    style = _clean(
        meta.get("product:retailer_item_id")
        or meta.get("product:sku") or "", 40,
    )
    category = _clean(meta.get("product:category") or "", 60)
    # Short labelled facts some shops print on the page itself
    # (Nike: "Colour Shown: White|Bright Crimson", "Style: IZ4812-100").
    # Only these labelled values are read, not description prose.
    text = html_lib.unescape(re.sub(r"<[^>]+>", " ", page_html))
    text = re.sub(r"\s+", " ", text)
    if not colour:
        match = re.search(
            r"colou?r shown\s*:\s*([A-Za-z0-9 |/&-]{2,80}?)(?=\s+(?:style|size|sold by|country)\b|\s*$)",
            text, re.IGNORECASE,
        )
        if match:
            colour = _clean(match.group(1), 80).strip(" |")
    if not style:
        match = re.search(
            r"\bstyle\s*:\s*([A-Za-z0-9][A-Za-z0-9-]{2,30})\b",
            text, re.IGNORECASE,
        )
        if match:
            style = _clean(match.group(1), 40)
    # JSON-LD Product blocks fill any gaps.
    for block in _JSONLD_RE.findall(page_html):
        try:
            data = json.loads(block.strip())
        except ValueError:
            continue
        nodes = data if isinstance(data, list) else [data]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            graph = node.get("@graph")
            candidates = graph if isinstance(graph, list) else [node]
            for candidate in candidates:
                if not isinstance(candidate, dict):
                    continue
                if not image:
                    raw_image = candidate.get("image")
                    if isinstance(raw_image, list) and raw_image:
                        raw_image = raw_image[0]
                    if isinstance(raw_image, dict):
                        raw_image = raw_image.get("url")
                    if isinstance(raw_image, str):
                        image = raw_image
                cand_type = str(candidate.get("@type") or "")
                is_product = (
                    "product" in cand_type.lower()
                    or isinstance(candidate.get("offers"), (dict, list))
                )
                if is_product:
                    if not title and isinstance(candidate.get("name"), str):
                        title = candidate["name"]
                    brand = brand or _brand_name(candidate.get("brand"))
                    if not colour and isinstance(candidate.get("color"), str):
                        colour = _clean(candidate["color"], 80)
                    if not style:
                        for key in ("sku", "mpn", "model"):
                            if isinstance(candidate.get(key), str):
                                style = _clean(candidate[key], 40)
                                break
                    if not category and isinstance(
                        candidate.get("category"), str,
                    ):
                        category = _clean(candidate["category"], 60)
                offers = candidate.get("offers")
                if isinstance(offers, list) and offers:
                    offers = offers[0]
                if isinstance(offers, dict):
                    if not price:
                        price = _price_value(offers.get("price"))
                    if not currency:
                        currency = _clean(
                            offers.get("priceCurrency") or "", 8,
                        ).upper()
    return {
        "image_url": _clean(image, 2048),
        "page_title": clean_page_title(title),
        "suggested_price": price,
        "currency": currency,
        "brand": brand,
        "colour": colour,
        "style": style,
        "category": category,
    }


async def import_from_url(url: str, existing_categories: list[str]) -> dict:
    """Full import: fetch -> image -> Gemini, with page-metadata
    fallback. When the page gave a title, title/description/
    category are ALWAYS returned (AI first, metadata facts if AI
    is unavailable) — never an image-only import. Clean
    unavailable dicts instead of raising for seller-facing
    failures; never fake suggestion text."""
    source_url = validate_url_shape(url)
    metadata: dict = {}
    try:
        final_url, content_type, body = await _fetch(
            source_url, IMAGE_MAX_BYTES,
        )
        page_title = ""
        suggested_price = ""
        currency = ""
        image_url = final_url
        image_bytes = body
        if content_type in ("text/html", "application/xhtml+xml", ""):
            if len(body) > HTML_MAX_BYTES:
                raise ImportUrlError(
                    "too_large",
                    "That page is too large to import. Add the photo "
                    "and details manually.",
                )
            metadata = extract_page_metadata(
                body.decode("utf-8", errors="ignore")
            )
            page_title = metadata["page_title"]
            suggested_price = metadata["suggested_price"]
            currency = metadata["currency"]
            if not metadata["image_url"]:
                raise ImportUrlError(
                    "no_image",
                    "No product image found on that page. Copy the "
                    "product photo address, or add the photo manually.",
                )
            image_url = validate_url_shape(
                urljoin(final_url, metadata["image_url"])
            )
            image_url, content_type, image_bytes = await _fetch(
                image_url, IMAGE_MAX_BYTES,
            )
        verified_type = _image_type_ok(content_type, image_bytes)
        if verified_type is None:
            raise ImportUrlError(
                "no_image",
                "That link is not a product page or image we can read. "
                "Paste the product page link, or add the photo manually.",
            )
    except ImportUrlError as exc:
        return {
            "available": False,
            "reason": exc.reason,
            "message": exc.message,
            "source_url": source_url,
        }
    suggestion = await call_gemini_vision(
        image_bytes, verified_type, existing_categories,
        context_title=page_title,
    )
    page_suggestion = metadata_suggestion(
        metadata, existing_categories,
        ai_reason="" if suggestion.get("available")
        else str(suggestion.get("reason") or "provider_error"),
    )
    if suggestion.get("available"):
        # AI preferred; page metadata only fills gaps it left.
        if page_suggestion:
            if not suggestion.get("description"):
                suggestion["description"] = page_suggestion["description"]
            if not suggestion.get("category"):
                suggestion["category"] = page_suggestion["category"]
        result = dict(suggestion)
    elif page_suggestion:
        # v1.0.16 fix: image-only import was the bug — the page
        # title was fetched then discarded when Gemini failed.
        result = page_suggestion
    else:
        # Direct image link, no page metadata: a meaningful file
        # name may title it; description stays blank, never invented.
        file_title = title_from_image_url(image_url)
        if file_title:
            ai_reason = str(suggestion.get("reason") or "provider_error")
            result = {
                "available": True,
                "title": file_title,
                "description": "",
                "category": category_from_text(
                    file_title, existing_categories,
                ),
                "confidence": "low",
                "basis": "Title from the image file name — "
                         "edit before listing",
                "source": "filename",
                "reason": ai_reason,
                "ai_reason": ai_reason,
                "message": (
                    _AI_UNAVAILABLE_MESSAGES.get(
                        ai_reason,
                        "AI identification is unavailable right now.",
                    ).replace(
                        "the details below came from the product page",
                        "the title below came from the image file name",
                    )
                    + " Type the description."
                ),
            }
        else:
            result = dict(suggestion)
            result["message"] = (
                suggestion.get("message", "")
                + " The product photo was imported — type the title "
                "and description."
            ).strip()
    result.update({
        "image_url": image_url,
        "source_url": source_url,
        "page_title": page_title,
        "suggested_price": suggested_price,
        "currency": currency,
    })
    return result
