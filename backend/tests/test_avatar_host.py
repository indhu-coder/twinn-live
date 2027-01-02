"""v1.0.21 AI Avatar Host + chat Q&A. Gemini mocked; no real call."""
import json
import uuid
from decimal import Decimal
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.avatar_host as avatar_host
from app.avatar_host import (
    generate_avatar_answer,
    generate_avatar_script,
    question_eligibility,
    read_last_answer,
    read_present_state,
    template_answer,
    template_script,
)
from app.memory_redis import MemoryRedis
from app.models import AuctionItem, Base, SellerProfile, Show, User
from app.shows import (
    AvatarAnswerRequest,
    AvatarConfigRequest,
    AvatarPresentRequest,
    AvatarScriptRequest,
    avatar_answer,
    avatar_present,
    avatar_provider,
    get_avatar_config,
    save_avatar_config,
    avatar_script,
    avatar_stop,
)

ITEM = {
    "title": "Nike Domain 3 Low Cricket Shoes",
    "description": "White cricket shoes with red accents.",
    "category": "Sneakers",
    "price": "5000",
    "currency": "INR",
    "condition": "",
    "shipping": "Shipping paid by buyer",
    "quantity": 1,
}


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


async def _show(factory, *, photo="/uploads/avatars/me.jpg"):
    seller_id = uuid.uuid4()
    show_id = uuid.uuid4()
    item_id = uuid.uuid4()
    async with factory() as session:
        session.add_all([
            User(id=seller_id, email="s@test", display_name="Indhu",
                 is_active=True, avatar_url=photo),
            SellerProfile(user_id=seller_id, store_name="Indhu Store"),
            Show(id=show_id, seller_id=seller_id, title="Sneakers show", currency="INR"),
            AuctionItem(
                id=item_id, show_id=show_id, title=ITEM["title"],
                description=ITEM["description"], category="Sneakers",
                starting_price=Decimal("5000"),
            ),
        ])
        await session.commit()
    return seller_id, show_id, item_id


def _request(redis):
    engine = SimpleNamespace(
        _channel=lambda show_id: f"auction:{show_id}:updates"
    )
    return SimpleNamespace(
        app=SimpleNamespace(
            state=SimpleNamespace(redis=redis, auction_engine=engine)
        )
    )


def test_template_script_facts_only():
    script = template_script(ITEM)
    assert "Nike Domain 3" in script
    assert "₹5,000" in script
    assert "discount" not in script.lower()
    assert "free shipping" not in script.lower()


@pytest.mark.asyncio
async def test_script_template_when_no_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    result = await generate_avatar_script(ITEM)
    assert result["source"] == "template"
    assert "listing details" in result["message"]


@pytest.mark.asyncio
async def test_script_ai_mocked(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"candidates": [{"content": {"parts": [
                {"text": json.dumps({"script": "Welcome friends, these "
                 "white Nike cricket shoes start at five thousand rupees. "
                 "Bid now and good luck!"})}
            ]}}]}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None, headers=None):
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    result = await generate_avatar_script(ITEM, "ta-IN")
    assert result["source"] == "ai"
    assert result["voice_lang"] == "ta-IN"


def test_question_eligibility_filters():
    assert question_eligibility("What size is this?")[0] is True
    assert question_eligibility("hi")[1] == "too_short"
    assert question_eligibility("visit www.spam.example free money")[1] == "spam"
    assert question_eligibility("you fraud seller")[1] == "abuse"
    assert question_eligibility("price?", is_seller=True)[1] == "seller_own"
    assert question_eligibility("x" * 300)[1] == "too_long"


def test_template_answer_grounded_and_unknown():
    assert "₹5,000" in template_answer(ITEM, "how much is it?")
    unknown = template_answer(ITEM, "what size and delivery time?")
    assert "hasn't added that detail" in unknown


@pytest.mark.asyncio
async def test_answer_ai_unknown_honest(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"candidates": [{"content": {"parts": [
                {"text": json.dumps({
                    "answer": "The seller hasn't added that detail in "
                              "the listing, so please ask the seller "
                              "in chat and they will confirm.",
                    "known": False,
                })}
            ]}}]}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None, headers=None):
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    result = await generate_avatar_answer(ITEM, "size UK 9 available?")
    assert result["known"] is False
    assert "hasn't added" in result["answer"]


@pytest.mark.asyncio
async def test_present_answer_stop_flow(session_factory, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    seller_id, show_id, item_id = await _show(session_factory)
    redis = MemoryRedis()
    pubsub = redis.pubsub()
    await pubsub.subscribe(f"auction:{show_id}:updates")
    user = {"sub": str(seller_id)}
    async with session_factory() as db:
        script = await avatar_script(
            AvatarScriptRequest(show_id=str(show_id), item_id=str(item_id)),
            user=user, db=db,
        )
        assert script["source"] == "template"
        # Avatar created from photo: config saved per seller.
        config = {
            "skin": "#c68863", "skin_shade": "#a96f4f", "hair": "#241612",
            "outfit": "#e91e63", "accent": "#ffd400", "lip": "#b23a48",
            "hair_style": "long", "beard": False,
        }
        saved = await save_avatar_config(
            AvatarConfigRequest(
                avatar_id="maya", avatar_name="Maya", avatar_config=config,
            ),
            user=user, db=db,
        )
        assert saved["saved"]["avatar_config"]["hair"] == "#241612"
        loaded = await get_avatar_config(user=user, db=db)
        assert loaded["saved"]["avatar_name"] == "Maya"
        assert (await avatar_provider(user=user))["connected"] is False
        # Character hosts: no photo shown, no consent gate.
        present = await avatar_present(
            str(show_id),
            AvatarPresentRequest(
                script=script["script"], item_id=str(item_id),
                avatar_id="maya", avatar_name="Maya",
                avatar_config=config,
            ),
            _request(redis), user=user, db=db,
        )
        assert present["presenting"] is True
        assert present["photo_url"] == ""
        assert present["avatar_id"] == "maya"
        assert present["avatar_config"]["outfit"] == "#e91e63"
        state = await read_present_state(redis, str(show_id))
        assert state["script"] == script["script"]
        # Toggle off = no answers.
        off = await avatar_answer(
            str(show_id),
            AvatarAnswerRequest(question="What is the price?"),
            _request(redis), user=user, db=db,
        )
        assert off == {"answered": False, "skipped": "toggle_off"}
        # Spam skipped (before cooldown is consumed).
        spam = await avatar_answer(
            str(show_id),
            AvatarAnswerRequest(
                question="free money at www.spam.example",
                answers_enabled=True,
            ),
            _request(redis), user=user, db=db,
        )
        assert spam["skipped"] == "spam"
        answered = await avatar_answer(
            str(show_id),
            AvatarAnswerRequest(
                question="How much does it cost?",
                asker_name="Priya", answers_enabled=True,
            ),
            _request(redis), user=user, db=db,
        )
        assert answered["answered"] is True
        assert "₹5,000" in answered["answer"]
        assert answered["asker_name"] == "Priya"
        last = await read_last_answer(redis, str(show_id))
        assert last["question"] == "How much does it cost?"
        # Cooldown: immediate second answer skipped.
        again = await avatar_answer(
            str(show_id),
            AvatarAnswerRequest(
                question="What colour is it?", answers_enabled=True,
            ),
            _request(redis), user=user, db=db,
        )
        assert again == {"answered": False, "skipped": "cooldown"}
        stopped = await avatar_stop(
            str(show_id), _request(redis), user=user, db=db,
        )
        assert stopped["presenting"] is False
        assert await read_present_state(redis, str(show_id)) is None
    # Broadcast events reached the room channel.
    types = []
    while not pubsub._queue.empty():
        message = pubsub._queue.get_nowait()
        if message["type"] == "message":
            types.append(json.loads(message["data"])["type"])
    assert "AVATAR_PRESENT" in types
    assert "AVATAR_ANSWER" in types
    assert "AVATAR_STOP" in types


@pytest.mark.asyncio
async def test_present_avatar_character_without_photo(session_factory):
    """Avatar character hosts without any seller photo; malformed
    config is cleaned to None, unknown avatar falls back to maya."""
    seller_id, show_id, _ = await _show(session_factory, photo=None)
    async with session_factory() as db:
        present = await avatar_present(
            str(show_id),
            AvatarPresentRequest(
                script="Hello buyers, bid now please!",
                avatar_id="unknown", avatar_name="Maya",
                avatar_config={"skin": "red", "hair_style": "mohawk"},
            ),
            _request(MemoryRedis()), user={"sub": str(seller_id)}, db=db,
        )
        assert present["presenting"] is True
        assert present["avatar_id"] == "maya"
        assert present["avatar_config"] is None
        assert present["photo_url"] == ""
