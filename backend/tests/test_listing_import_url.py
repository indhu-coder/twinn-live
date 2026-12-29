"""v1.0.15/v1.0.16: product URL import (mocked fetch + Gemini).

No real Nike fetch and no real Gemini call is made. v1.0.16:
when Gemini is unavailable, title/description/category come
from page metadata — never an image-only import.
"""
import pytest

import app.listing_import as listing_import
from app.listing_import import (
    ImportUrlError,
    extract_page_metadata,
    import_from_url,
    validate_url_shape,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40
NIKE_HTML = b"""<html><head>
<meta property="og:title" content="Nike Domain 3 Low Cricket Shoes">
<meta property="og:image" content="https://cdn.example.com/domain3.png">
<meta property="product:price:amount" content="13995">
<meta property="product:price:currency" content="INR">
</head><body>long page description that must not be copied</body></html>"""


def test_extract_metadata_og_and_jsonld():
    meta = extract_page_metadata(NIKE_HTML.decode())
    assert meta["page_title"] == "Nike Domain 3 Low Cricket Shoes"
    assert meta["image_url"] == "https://cdn.example.com/domain3.png"
    assert meta["suggested_price"] == "13995"
    assert meta["currency"] == "INR"
    jsonld = extract_page_metadata(
        '<script type="application/ld+json">{"@type":"Product",'
        '"name":"Toy Car","image":["https://cdn.example.com/car.jpg"],'
        '"offers":{"price":"499.50","priceCurrency":"INR"}}</script>'
    )
    assert jsonld["page_title"] == "Toy Car"
    assert jsonld["suggested_price"] == "499.5"


def test_validate_url_shape_rejects_bad_links():
    for bad in ("file:///etc/passwd", "https://user:pass@example.com/x",
                "https://localhost/admin", "not a url", ""):
        with pytest.raises(ImportUrlError):
            validate_url_shape(bad)
    with pytest.raises(ImportUrlError):
        validate_url_shape("https://example.com:8443/x")
    assert validate_url_shape(" https://www.nike.in/p/1 ") == \
        "https://www.nike.in/p/1"


@pytest.mark.asyncio
async def test_ssrf_private_and_localhost_blocked(monkeypatch):
    with pytest.raises(ImportUrlError) as exc:
        await listing_import._assert_public_host("127.0.0.1")
    assert exc.value.reason == "blocked_url"
    with pytest.raises(ImportUrlError):
        await listing_import._assert_public_host("10.0.0.5")
    # Hostname resolving to a private address is blocked too.
    monkeypatch.setattr(
        listing_import.socket, "getaddrinfo",
        lambda *a, **k: [(2, 1, 6, "", ("192.168.1.10", 443))],
    )
    with pytest.raises(ImportUrlError):
        await listing_import._assert_public_host("sneaky.example.com")
    # Public resolution passes.
    monkeypatch.setattr(
        listing_import.socket, "getaddrinfo",
        lambda *a, **k: [(2, 1, 6, "", ("93.184.216.34", 443))],
    )
    await listing_import._assert_public_host("example.com")


class _FakeStream:
    def __init__(self, status, headers, body=b""):
        self.status_code = status
        self.headers = headers
        self._body = body

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def aiter_bytes(self):
        yield self._body


class _FakeClient:
    responses = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    def stream(self, method, url, headers=None):
        return _FakeClient.responses.pop(0)


@pytest.mark.asyncio
async def test_redirect_to_private_blocked(monkeypatch):
    _FakeClient.responses = [
        _FakeStream(302, {"location": "http://127.0.0.1/admin"}),
    ]
    monkeypatch.setattr(listing_import.httpx, "AsyncClient", _FakeClient)
    monkeypatch.setattr(
        listing_import.socket, "getaddrinfo",
        lambda *a, **k: [(2, 1, 6, "", ("93.184.216.34", 443))],
    )
    with pytest.raises(ImportUrlError) as exc:
        await listing_import._fetch("https://example.com/product", 1024)
    assert exc.value.reason == "blocked_url"


def _mock_fetch(monkeypatch, pages):
    async def fake_fetch(url, max_bytes):
        return pages[url]
    monkeypatch.setattr(listing_import, "_fetch", fake_fetch)


def _mock_gemini(monkeypatch, result=None):
    async def fake_vision(image, content_type, categories, context_title=""):
        assert image == PNG
        return result or {
            "available": True,
            "title": "Nike Domain 3 Low Cricket Shoes",
            "description": "White cricket shoes with crimson accents.",
            "category": "Sneakers",
            "confidence": "high",
            "basis": "shoe photo and page title match",
            "source": "vision",
        }
    monkeypatch.setattr(listing_import, "call_gemini_vision", fake_vision)


@pytest.mark.asyncio
async def test_import_product_page(monkeypatch):
    _mock_fetch(monkeypatch, {
        "https://www.nike.in/nike-react-domain-3/p/29403288": (
            "https://www.nike.in/nike-react-domain-3/p/29403288",
            "text/html", NIKE_HTML,
        ),
        "https://cdn.example.com/domain3.png": (
            "https://cdn.example.com/domain3.png", "image/png", PNG,
        ),
    })
    _mock_gemini(monkeypatch)
    result = await import_from_url(
        "https://www.nike.in/nike-react-domain-3/p/29403288", [],
    )
    assert result["available"] is True
    assert result["category"] == "Sneakers"
    assert result["image_url"] == "https://cdn.example.com/domain3.png"
    assert result["suggested_price"] == "13995"
    assert result["currency"] == "INR"
    assert "must not be copied" not in result["description"]


@pytest.mark.asyncio
async def test_import_direct_image_url(monkeypatch):
    _mock_fetch(monkeypatch, {
        "https://cdn.example.com/shoe.png": (
            "https://cdn.example.com/shoe.png", "image/png", PNG,
        ),
    })
    _mock_gemini(monkeypatch)
    result = await import_from_url("https://cdn.example.com/shoe.png", [])
    assert result["available"] is True
    assert result["suggested_price"] == ""


@pytest.mark.asyncio
async def test_import_no_image_and_blocked_site_honest(monkeypatch):
    _mock_fetch(monkeypatch, {
        "https://example.com/empty": (
            "https://example.com/empty", "text/html",
            b"<html><head><title>Empty</title></head></html>",
        ),
    })
    result = await import_from_url("https://example.com/empty", [])
    assert result["available"] is False
    assert result["reason"] == "no_image"

    async def blocked(url, max_bytes):
        raise ImportUrlError("site_blocked", "That site blocked the import.")
    monkeypatch.setattr(listing_import, "_fetch", blocked)
    result = await import_from_url("https://example.com/product", [])
    assert result["available"] is False
    assert result["reason"] == "site_blocked"
    assert "manually" in result["message"] or "blocked" in result["message"]


NIKE_PAGE_HTML = b"""<html><head>
<title>Buy Nike Domain 3 Low Cricket Shoes Online | Nike India</title>
<meta property="og:title" content="Buy Nike Domain 3 Low Cricket Shoes Online | Nike India">
<meta property="og:image" content="https://cdn.example.com/domain3.png">
<meta property="product:price:amount" content="13995">
<meta property="product:price:currency" content="INR">
</head><body>Colour Shown: White|Bright Crimson|Mystic Dates
Style: IZ4812-100
long page description that must not be copied verbatim into the listing
</body></html>"""


def _mock_nike_page(monkeypatch):
    _mock_fetch(monkeypatch, {
        "https://www.nike.in/nike-react-domain-3/p/29403288": (
            "https://www.nike.in/nike-react-domain-3/p/29403288",
            "text/html", NIKE_PAGE_HTML,
        ),
        "https://cdn.example.com/domain3.png": (
            "https://cdn.example.com/domain3.png", "image/png", PNG,
        ),
    })


@pytest.mark.parametrize("reason", [
    "not_configured", "provider_error", "rate_limited", "low_signal",
])
@pytest.mark.asyncio
async def test_import_metadata_fallback_when_ai_unavailable(
    monkeypatch, reason,
):
    _mock_nike_page(monkeypatch)
    _mock_gemini(monkeypatch, {
        "available": False, "reason": reason,
        "message": "AI unavailable.",
    })
    result = await import_from_url(
        "https://www.nike.in/nike-react-domain-3/p/29403288", [],
    )
    # Image AND title/description/category — never image-only.
    assert result["available"] is True
    assert result["source"] == "page"
    assert result["ai_reason"] == reason
    assert result["image_url"] == "https://cdn.example.com/domain3.png"
    assert result["title"] == "Nike Domain 3 Low Cricket Shoes"
    assert result["category"] == "Sneakers"
    assert "White|Bright Crimson|Mystic Dates" in result["description"]
    assert "IZ4812-100" in result["description"]
    assert "₹13,995" in result["description"]
    assert "must not be copied" not in result["description"]
    assert "product page" in result["message"]
    assert result["suggested_price"] == "13995"


@pytest.mark.asyncio
async def test_import_ai_success_preferred_over_metadata(monkeypatch):
    _mock_nike_page(monkeypatch)
    _mock_gemini(monkeypatch)  # default AI success
    result = await import_from_url(
        "https://www.nike.in/nike-react-domain-3/p/29403288", [],
    )
    assert result["available"] is True
    assert result["source"] == "vision"
    assert result["description"] == \
        "White cricket shoes with crimson accents."


@pytest.mark.asyncio
async def test_import_missing_key_direct_image_filename(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    _mock_fetch(monkeypatch, {
        "https://cdn.example.com/nike-domain-cricket-shoes.png": (
            "https://cdn.example.com/nike-domain-cricket-shoes.png",
            "image/png", PNG,
        ),
        "https://cdn.example.com/a1b2c3d4e5f6.png": (
            "https://cdn.example.com/a1b2c3d4e5f6.png",
            "image/png", PNG,
        ),
    })
    result = await import_from_url(
        "https://cdn.example.com/nike-domain-cricket-shoes.png", [],
    )
    assert result["available"] is True
    assert result["source"] == "filename"
    assert result["title"] == "Nike Domain Cricket Shoes"
    assert result["description"] == ""  # never invented
    assert result["category"] == "Sneakers"
    # Hash filename: honest blank, image still imported.
    result = await import_from_url(
        "https://cdn.example.com/a1b2c3d4e5f6.png", [],
    )
    assert result["available"] is False
    assert result["reason"] == "not_configured"
    assert result["image_url"] == "https://cdn.example.com/a1b2c3d4e5f6.png"
