"""v1.0.24 REAL Anam avatar host + chat Q&A. Anam/Gemini mocked."""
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
    AnamError,
    anam_create_avatar,
    anam_persona_config,
    anam_session_token,
    avatar_provider_status,
    claim_anam_slot,
    clean_spoken_script,
    generate_avatar_answer,
    generate_avatar_script,
    question_eligibility,
    read_last_answer,
    read_present_state,
    release_anam_slot,
    template_answer,
    template_script,
)
from app.memory_redis import MemoryRedis
from app.models import AuctionItem, Base, SellerProfile, Show, User
from app.shows import (
    AnamCreateAvatarRequest,
    AnamSessionRequest,
    AvatarAnswerRequest,
    AvatarConfigRequest,
    AvatarPresentRequest,
    AvatarScriptRequest,
    anam_create,
    anam_session,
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


def test_template_script_nike_meta_stripped_exact():
    """Recording bug: title repeated + Colour shown pipe list +
    Style: none + page price spoken. None may survive."""
    item = {
        "title": "Nike Domain 3 Low Cricket Shoes",
        "description": (
            "Nike Domain 3 Low Cricket Shoes. Colour shown: "
            "White|Bright Crimson|Mystic Dates. Style: none. "
            "Page price ₹13,995 — check and edit details before "
            "listing."
        ),
        "category": "Sneakers",
        "price": "12500",
        "currency": "INR",
    }
    script = template_script(item)
    assert script == (
        "Hello everyone, welcome to the show. Next up is Nike "
        "Domain 3 Low Cricket Shoes. It comes in white with "
        "bright crimson and mystic dates accents. Bidding "
        "starts at ₹12,500. Place your bid now, and good luck!"
    )
    assert script.count("Nike Domain 3") == 1
    assert "13,995" not in script
    assert "Style" not in script and "|" not in script


def test_clean_spoken_script_one_price_no_repeat():
    cleaned = clean_spoken_script(
        "Next up is Nike Domain 3 Low Cricket Shoes. Nike "
        "Domain 3 Low Cricket Shoes. Colour shown: "
        "White|Bright Crimson. Style: none. Page price "
        "₹13,995 — check and edit details. Bidding starts "
        "at ₹12,500.",
        "Nike Domain 3 Low Cricket Shoes", "₹12,500",
    )
    assert cleaned.count("Nike Domain 3") == 1
    assert "₹13,995" not in cleaned and "₹12,500" in cleaned
    assert "white with bright crimson accents" in cleaned
    assert "Style" not in cleaned


def test_anam_persona_config_client_brain():
    config = anam_persona_config(
        {"anam_avatar_id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
         "anam_voice_id": "11111111-2222-3333-4444-555555555555",
         "avatar_name": "Indhu"},
    )
    assert config["avatarModel"] == "cara-4.1-express"
    assert config["llmId"] == "CUSTOMER_CLIENT_V1"
    assert config["skipGreeting"] is True
    assert config["maxSessionLengthSeconds"] == 180
    # Persona id only (from Lab) is honoured.
    by_persona = anam_persona_config(
        {"anam_persona_id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"}
    )
    assert by_persona["personaId"].startswith("aaaaaaaa")
    # Malformed ids fall back to stock real avatar, never cartoon.
    fallback = anam_persona_config({"anam_avatar_id": "maya"})
    assert fallback["avatarId"] != "maya"


@pytest.mark.asyncio
async def test_anam_session_token_mocked(monkeypatch):
    monkeypatch.setenv("ANAM_API_KEY", "test-key")
    seen = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"sessionToken": "tok-123"}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method, url, headers=None, **kw):
            seen.update(method=method, url=url, headers=headers, **kw)
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    result = await anam_session_token({"avatar_name": "Indhu"})
    assert result["session_token"] == "tok-123"
    assert seen["url"].endswith("/v1/auth/session-token")
    assert seen["headers"]["Authorization"] == "Bearer test-key"
    assert seen["json"]["maxSessions"] == 1
    assert seen["json"]["personaConfig"]["llmId"] == "CUSTOMER_CLIENT_V1"


@pytest.mark.asyncio
async def test_anam_no_key_setup_pending(monkeypatch):
    monkeypatch.delenv("ANAM_API_KEY", raising=False)
    status = avatar_provider_status()
    assert status["connected"] is False
    assert status["setup_pending"] is True
    with pytest.raises(AnamError) as exc:
        await anam_session_token({})
    assert exc.value.status == 409


@pytest.mark.asyncio
async def test_anam_create_avatar_mocked(monkeypatch):
    monkeypatch.setenv("ANAM_API_KEY", "test-key")
    seen = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
                    "displayName": "Indhu",
                    "portraitImageUrl": "https://example.com/p.png",
                    "availableVersions": ["cara-4.1-express"]}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method, url, headers=None, **kw):
            seen.update(method=method, url=url, **kw)
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    avatar = await anam_create_avatar("Indhu", b"\xff\xd8photo", "image/jpeg")
    assert avatar["id"].startswith("aaaaaaaa")
    assert seen["url"].endswith("/v1/avatars")
    assert seen["data"]["displayName"] == "Indhu"
    assert seen["data"]["avatarModel"] == "cara-4.1-express"
    assert "imageFile" in seen["files"]


@pytest.mark.asyncio
async def test_anam_slot_concurrency_free_plan():
    redis = MemoryRedis()
    assert await claim_anam_slot(redis, "show:1", "buyer-a")
    # Same viewer may refresh; a second viewer is refused (Free=1).
    assert await claim_anam_slot(redis, "show:1", "buyer-a")
    assert await claim_anam_slot(redis, "show:1", "buyer-b") is None
    await release_anam_slot(redis, "show:1", "buyer-a")
    assert await claim_anam_slot(redis, "show:1", "buyer-b")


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
    monkeypatch.setenv("ANAM_API_KEY", "test-key")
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
        # Real Anam avatar ids saved per seller.
        saved = await save_avatar_config(
            AvatarConfigRequest(
                anam_avatar_id="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
                anam_voice_id="11111111-2222-3333-4444-555555555555",
                avatar_name="Indhu",
                avatar_image_url="https://example.com/p.png",
            ),
            user=user, db=db,
        )
        assert saved["saved"]["anam_avatar_id"].startswith("aaaaaaaa")
        loaded = await get_avatar_config(user=user, db=db)
        assert loaded["saved"]["avatar_name"] == "Indhu"
        assert (await avatar_provider(user=user))["connected"] is True
        present = await avatar_present(
            str(show_id),
            AvatarPresentRequest(
                script=script["script"], item_id=str(item_id),
                avatar_name="Indhu",
            ),
            _request(redis), user=user, db=db,
        )
        assert present["presenting"] is True
        assert present["provider"] == "anam"
        assert present["anam_avatar_id"].startswith("aaaaaaaa")
        assert present["max_session_seconds"] == 180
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
async def test_present_setup_pending_without_key(
    session_factory, monkeypatch
):
    """No ANAM_API_KEY: present is refused honestly, no cartoon."""
    monkeypatch.delenv("ANAM_API_KEY", raising=False)
    seller_id, show_id, _ = await _show(session_factory, photo=None)
    async with session_factory() as db:
        with pytest.raises(HTTPException) as exc:
            await avatar_present(
                str(show_id),
                AvatarPresentRequest(script="Hello buyers, bid now!"),
                _request(MemoryRedis()),
                user={"sub": str(seller_id)}, db=db,
            )
        assert exc.value.status_code == 409
        assert "ANAM_API_KEY" in exc.value.detail


@pytest.mark.asyncio
async def test_anam_session_endpoint_viewer_and_slot(
    session_factory, monkeypatch
):
    """Buyer token only while presenting; second buyer refused
    on Free concurrency; key never in the response."""
    monkeypatch.setenv("ANAM_API_KEY", "test-key")

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"sessionToken": "tok-viewer"}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method, url, headers=None, **kw):
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    seller_id, show_id, item_id = await _show(session_factory)
    redis = MemoryRedis()
    async with session_factory() as db:
        # Not presenting yet: no token (protects Free minutes).
        with pytest.raises(HTTPException) as exc:
            await anam_session(
                AnamSessionRequest(show_id=str(show_id), purpose="view"),
                _request(redis), user={"sub": str(uuid.uuid4())}, db=db,
            )
        assert exc.value.status_code == 409
        await avatar_present(
            str(show_id),
            AvatarPresentRequest(
                script="Hello buyers, bid now please!",
                item_id=str(item_id),
            ),
            _request(redis), user={"sub": str(seller_id)}, db=db,
        )
        buyer_a = str(uuid.uuid4())
        result = await anam_session(
            AnamSessionRequest(show_id=str(show_id), purpose="view"),
            _request(redis), user={"sub": buyer_a}, db=db,
        )
        assert result["session_token"] == "tok-viewer"
        assert "test-key" not in json.dumps(result)
        with pytest.raises(HTTPException) as exc:
            await anam_session(
                AnamSessionRequest(show_id=str(show_id), purpose="view"),
                _request(redis), user={"sub": str(uuid.uuid4())}, db=db,
            )
        assert exc.value.status_code == 409


@pytest.mark.asyncio
async def test_anam_create_endpoint_consent_and_save(
    session_factory, monkeypatch
):
    monkeypatch.setenv("ANAM_API_KEY", "test-key")

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
                    "displayName": "Indhu",
                    "portraitImageUrl": "https://example.com/p.png"}

    class FakeClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method, url, headers=None, **kw):
            return FakeResponse()

    monkeypatch.setattr(avatar_host.httpx, "AsyncClient", FakeClient)
    seller_id, _, _ = await _show(session_factory)
    import base64 as _b64
    photo = _b64.b64encode(b"\xff\xd8" + b"x" * 200).decode()
    async with session_factory() as db:
        with pytest.raises(HTTPException) as exc:
            await anam_create(
                AnamCreateAvatarRequest(
                    display_name="Indhu", image_base64=photo,
                    mime="image/jpeg", consent_own_photo=False,
                ),
                user={"sub": str(seller_id)}, db=db,
            )
        assert exc.value.status_code == 422
        result = await anam_create(
            AnamCreateAvatarRequest(
                display_name="Indhu", image_base64=photo,
                mime="image/jpeg", consent_own_photo=True,
            ),
            user={"sub": str(seller_id)}, db=db,
        )
        assert result["saved"]["anam_avatar_id"].startswith("aaaaaaaa")
