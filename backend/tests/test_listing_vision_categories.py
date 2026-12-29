"""v1.0.14: Gemini vision listing suggestion (mocked) + seller
custom categories. No real Gemini call is made."""
import base64
import uuid

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.listing_suggest as listing_suggest
import app.shows as shows
from app.listing_suggest import normalize_category, parse_suggestion
from app.models import Base, SellerProfile, User
from app.shows import (
    CategoryCreateRequest,
    ListingSuggestRequest,
    create_seller_category,
    list_seller_categories,
    listing_suggest as listing_suggest_endpoint,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


async def _seller(factory):
    seller_id = uuid.uuid4()
    async with factory() as session:
        session.add_all([
            User(id=seller_id, email="s@test", display_name="S", is_active=True),
            SellerProfile(user_id=seller_id, store_name="S"),
        ])
        await session.commit()
    return seller_id


def test_normalize_category_books_and_custom():
    assert normalize_category(" books ") == "Books"
    assert normalize_category("BOOKS") == "Books"
    assert normalize_category("toys") == "Toys"
    assert normalize_category("home & living") == "Home & Living"
    assert normalize_category("For You") is None
    assert normalize_category("x") is None
    assert normalize_category("") is None
    assert normalize_category(None) is None


def test_parse_suggestion_book_json():
    result = parse_suggestion(
        '{"title": "Atomic Habits by James Clear", '
        '"description": "A paperback book with a white and gold cover.", '
        '"category": "books", "confidence": "high", '
        '"basis": "cover title and author are legible"}'
    )
    assert result["available"] is True
    assert result["category"] == "Books"
    assert "Atomic Habits" in result["title"]


def test_parse_suggestion_rejects_fake_and_low_signal():
    assert parse_suggestion(
        {"title": "Featured Product", "description": "x",
         "category": "", "confidence": "low", "basis": ""}
    ) is None
    assert parse_suggestion(
        {"title": "", "description": "", "category": "",
         "confidence": "low", "basis": "no product visible"}
    ) is None
    assert parse_suggestion("not json") is None


@pytest.mark.asyncio
async def test_missing_gemini_key_is_clean_unavailable(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    result = await listing_suggest.call_gemini_vision(PNG, "image/png", [])
    assert result["available"] is False
    assert result["reason"] == "not_configured"
    assert "Featured" not in result["message"]


@pytest.mark.asyncio
async def test_provider_error_is_clean_unavailable(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")

    class FakeResponse:
        status_code = 500

        def json(self):
            return {}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            return FakeResponse()

    monkeypatch.setattr(listing_suggest.httpx, "AsyncClient", FakeClient)
    result = await listing_suggest.call_gemini_vision(PNG, "image/png", [])
    assert result["available"] is False
    assert result["reason"] == "provider_error"


@pytest.mark.asyncio
async def test_endpoint_identifies_book_mocked(session_factory, monkeypatch):
    seller_id = await _seller(session_factory)

    async def fake_vision(image_bytes, content_type, existing):
        assert image_bytes == PNG
        return parse_suggestion(
            {"title": "Book", "description": "A colourful book cover.",
             "category": "Books", "confidence": "medium",
             "basis": "clearly a book; cover text is not legible"}
        )

    monkeypatch.setattr(shows, "call_gemini_vision", fake_vision)
    async with session_factory() as session:
        result = await listing_suggest_endpoint(
            ListingSuggestRequest(
                content_type="image/png",
                data_base64=base64.b64encode(PNG).decode(),
            ),
            user={"sub": str(seller_id)},
            db=session,
        )
    assert result["available"] is True
    assert result["category"] == "Books"
    assert result["title"] == "Book"


@pytest.mark.asyncio
async def test_endpoint_rejects_invalid_image(session_factory):
    seller_id = await _seller(session_factory)
    async with session_factory() as session:
        with pytest.raises(HTTPException) as exc:
            await listing_suggest_endpoint(
                ListingSuggestRequest(
                    content_type="image/png",
                    data_base64=base64.b64encode(b"notanimage").decode(),
                ),
                user={"sub": str(seller_id)},
                db=session,
            )
    assert exc.value.status_code == 422
    async with session_factory() as session:
        with pytest.raises(HTTPException):
            await listing_suggest_endpoint(
                ListingSuggestRequest(image_url="https://example.com/x.jpg"),
                user={"sub": str(seller_id)},
                db=session,
            )


@pytest.mark.asyncio
async def test_custom_category_create_dedupe_list(session_factory):
    seller_id = await _seller(session_factory)
    async with session_factory() as session:
        created = await create_seller_category(
            CategoryCreateRequest(name=" toys "),
            user={"sub": str(seller_id)}, db=session,
        )
    assert created["name"] == "Toys"
    assert created["custom"] is True
    async with session_factory() as session:
        again = await create_seller_category(
            CategoryCreateRequest(name="TOYS"),
            user={"sub": str(seller_id)}, db=session,
        )
    assert again["custom_categories"] == ["Toys"]
    async with session_factory() as session:
        listed = await list_seller_categories(
            user={"sub": str(seller_id)}, db=session,
        )
    assert "Books" in listed["sample_categories"]
    assert listed["custom_categories"] == ["Toys"]
    assert "Toys" in listed["categories"]


@pytest.mark.asyncio
async def test_listing_save_registers_custom_category(session_factory):
    from app.shows import ScheduleShowRequest, schedule_show

    seller_id = await _seller(session_factory)
    body = ScheduleShowRequest(
        title="Book drop",
        items=[{
            "title": "Atomic Habits",
            "starting_price": "299",
            "category": "books",
        }, {
            "title": "Plush bear",
            "starting_price": "499",
            "category": "Toys",
        }],
    )
    async with session_factory() as session:
        result = await schedule_show(
            body, user={"sub": str(seller_id)}, db=session,
        )
    categories = [item["category"] for item in result["items"]]
    assert categories == ["Books", "Toys"]
    async with session_factory() as session:
        listed = await list_seller_categories(
            user={"sub": str(seller_id)}, db=session,
        )
    # Books is a sample suggestion; Toys persisted as seller custom.
    assert listed["custom_categories"] == ["Toys"]


def _gemini_client(monkeypatch, responses, seen_urls):
    class FakeResponse:
        def __init__(self, status_code, payload=None):
            self.status_code = status_code
            self._payload = payload or {}

        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, **kwargs):
            seen_urls.append(url)
            status_code, payload = responses[min(len(seen_urls) - 1, len(responses) - 1)]
            return FakeResponse(status_code, payload)

    monkeypatch.setattr(listing_suggest.httpx, "AsyncClient", FakeClient)


def _gemini_payload(suggestion):
    import json as _json

    return {"candidates": [{"content": {"parts": [{"text": _json.dumps(suggestion)}]}}]}


@pytest.mark.asyncio
async def test_model_fallback_on_404_identifies_shoe(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-retired-model")
    seen = []
    _gemini_client(
        monkeypatch,
        [
            (404, {}),
            (200, _gemini_payload({
                "title": "White and Red Cricket Shoes",
                "description": "White cricket shoes with red accents and spiked sole.",
                "category": "Sneakers",
                "confidence": "high",
                "basis": "cricket shoe with spikes visible",
            })),
        ],
        seen,
    )
    result = await listing_suggest.call_gemini_vision(PNG, "image/png", [])
    assert result["available"] is True
    assert result["category"] == "Sneakers"
    assert "Cricket Shoes" in result["title"]
    assert len(seen) == 2
    assert "gemini-retired-model" in seen[0]
    assert "gemini-2.5-flash-lite" in seen[1]


@pytest.mark.asyncio
async def test_quota_429_no_model_fallback_honest_message(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    seen = []
    _gemini_client(monkeypatch, [(429, {})], seen)
    result = await listing_suggest.call_gemini_vision(PNG, "image/png", [])
    assert result["available"] is False
    assert result["reason"] == "rate_limited"
    assert "free limit" in result["message"]
    assert len(seen) == 1  # quota never retries another model


@pytest.mark.asyncio
async def test_ai_success_book_title_description_category(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    seen = []
    _gemini_client(
        monkeypatch,
        [(200, _gemini_payload({
            "title": "Atomic Habits by James Clear",
            "description": "Paperback book with a white and gold cover.",
            "category": "Books",
            "confidence": "high",
            "basis": "cover title and author legible",
        }))],
        seen,
    )
    # Large upload bytes pass through to the provider unchanged.
    result = await listing_suggest.call_gemini_vision(
        PNG + b"\x00" * (2 * 1024 * 1024), "image/png", []
    )
    assert result["available"] is True
    assert result["title"] == "Atomic Habits by James Clear"
    assert result["description"]
    assert result["category"] == "Books"
