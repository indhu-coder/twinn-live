"""Product URL import (v1.0.15): safely fetch a seller-supplied
product page (or direct image URL), extract the main image +
title/price metadata, and hand the image to Gemini vision.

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

from app.listing_suggest import call_gemini_vision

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


def extract_page_metadata(page_html: str) -> dict:
    """og:/twitter:/JSON-LD image, title, price — metadata only."""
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
                if not title and isinstance(candidate.get("name"), str):
                    title = candidate["name"]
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
        "page_title": _clean(title, 200),
        "suggested_price": price,
        "currency": currency,
    }


async def import_from_url(url: str, existing_categories: list[str]) -> dict:
    """Full import: fetch -> image -> Gemini. Clean unavailable
    dicts (with image_url when we got one) instead of raising for
    seller-facing failures; never fake suggestion text."""
    source_url = validate_url_shape(url)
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
    result = {
        **suggestion,
        "image_url": image_url,
        "source_url": source_url,
        "page_title": page_title,
        "suggested_price": suggested_price,
        "currency": currency,
    }
    if not suggestion.get("available"):
        result["message"] = (
            suggestion.get("message", "")
            + " The product photo was imported — type the title and "
            "description."
        ).strip()
    return result
