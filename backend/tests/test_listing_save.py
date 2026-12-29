"""Listing-save path: a brand-new become-seller user creating listings.

Regression coverage for "creation of listings not saving" (2026-12-29):
price typed with ₹/commas, uploaded-photo path, imported product-page
image URL, custom category, auction + buy_now, and plain 422 detail
for bad input.
"""

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.auth as auth_module
import app.shows as shows_module
from app.auth import create_access_token, hash_password
from app.main import app
from app.models import Base, User


@pytest_asyncio.fixture
async def session_factory(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(auth_module, "AsyncSessionLocal", factory)
    monkeypatch.setattr(shows_module, "AsyncSessionLocal", factory)
    monkeypatch.setenv("JWT_SECRET", "test-only-signing-secret")
    yield factory
    await engine.dispose()


def _client() -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


async def _new_seller_headers(factory) -> dict[str, str]:
    async with factory() as session:
        user = User(
            email="new-seller@example.com",
            display_name="New Seller",
            password_hash=hash_password("Password123!"),
            is_active=True,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        user_id = str(user.id)
    headers = {"Authorization": f"Bearer {create_access_token(user_id)}"}
    async with _client() as client:
        response = await client.post("/api/auth/become-seller", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["user"]["role"] == "seller"
    return headers


def _listing(**overrides):
    payload = {
        "title": "Nike Domain 3 Low Cricket Shoes",
        "description": "White cricket shoes imported from the product page.",
        "image_url": "https://static.nike.com/a/images/t_PDP_1280_v1/f_auto,q_auto:eco/example/nike-domain-3.png",
        "image_urls": [
            "https://static.nike.com/a/images/t_PDP_1280_v1/f_auto,q_auto:eco/example/nike-domain-3.png"
        ],
        "starting_price": "13995",
        "min_increment": "1.00",
        "listing_type": "auction",
        "quantity": 1,
        "condition": None,
        "category": "Sneakers",
        "giveaway_followers_only": False,
        "giveaway_duration_seconds": 60,
        "giveaway_eligibility": "everyone",
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_new_seller_creates_show_with_auction_and_buy_now(session_factory):
    headers = await _new_seller_headers(session_factory)
    async with _client() as client:
        created = await client.post(
            "/api/shows",
            headers=headers,
            json={
                "title": "My first live show",
                "description": "Category: Sneakers",
                "currency": "INR",
                "items": [
                    _listing(),
                    _listing(
                        title="Uploaded book",
                        description="A book identified from an uploaded photo.",
                        image_url="/uploads/listings/abc123.jpg",
                        image_urls=["/uploads/listings/abc123.jpg"],
                        starting_price="499",
                        listing_type="buy_now",
                        category="My Custom Shelf",
                    ),
                ],
            },
        )
        assert created.status_code == 201, created.text
        show_id = created.json()["show_id"]
        assert created.json()["item_count"] == 2

        # Adding another listing to the same show also saves.
        added = await client.post(
            f"/api/shows/{show_id}/items",
            headers=headers,
            json=_listing(title="Second auction item", starting_price="250"),
        )
        assert added.status_code == 201, added.text
        assert added.json()["title"] == "Second auction item"

        detail = await client.get(f"/api/shows/{show_id}")
    assert detail.status_code == 200
    titles = [item["title"] for item in detail.json()["items"]]
    assert titles == [
        "Nike Domain 3 Low Cricket Shoes",
        "Uploaded book",
        "Second auction item",
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "price", ["₹13,995", "13,995", "Rs. 13,995", " 13995.00 ", "₹ 499"]
)
async def test_listing_price_accepts_rupee_and_commas(session_factory, price):
    headers = await _new_seller_headers(session_factory)
    async with _client() as client:
        created = await client.post(
            "/api/shows",
            headers=headers,
            json={
                "title": "Price format show",
                "currency": "INR",
                "items": [_listing(starting_price=price, min_increment="₹10")],
            },
        )
    assert created.status_code == 201, created.text
    item = created.json()["items"][0]
    assert float(item["starting_price"]) > 0


@pytest.mark.asyncio
async def test_bad_listing_input_returns_specific_422(session_factory):
    headers = await _new_seller_headers(session_factory)
    async with _client() as client:
        created = await client.post(
            "/api/shows",
            headers=headers,
            json={
                "title": "Bad input show",
                "currency": "INR",
                "items": [_listing(image_url="data:image/jpeg;base64,AAAA",
                                    image_urls=["data:image/jpeg;base64,AAAA"])],
            },
        )
    assert created.status_code == 422
    detail = created.json()["detail"]
    text = str(detail)
    assert "image_url" in text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtu.be/dQw4w9WgXcQ?si=abc",
        "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        "https://www.youtube.com/live/dQw4w9WgXcQ",
        "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=5",
    ],
)
async def test_listing_youtube_link_saved_and_returned(session_factory, url):
    headers = await _new_seller_headers(session_factory)
    async with _client() as client:
        created = await client.post(
            "/api/shows",
            headers=headers,
            json={
                "title": "Video show",
                "currency": "INR",
                "items": [_listing(youtube_url=url)],
            },
        )
        assert created.status_code == 201, created.text
        item = created.json()["items"][0]
        assert item["youtube_video_id"] == "dQw4w9WgXcQ"
        assert item["youtube_url"] == (
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        )
        detail = await client.get(f"/api/shows/{created.json()['show_id']}")
    assert detail.json()["items"][0]["youtube_video_id"] == "dQw4w9WgXcQ"


@pytest.mark.asyncio
async def test_listing_youtube_invalid_link_plain_422(session_factory):
    headers = await _new_seller_headers(session_factory)
    async with _client() as client:
        created = await client.post(
            "/api/shows",
            headers=headers,
            json={
                "title": "Bad video show",
                "currency": "INR",
                "items": [_listing(youtube_url="https://example.com/video")],
            },
        )
    assert created.status_code == 422
    assert "YouTube" in str(created.json()["detail"])
