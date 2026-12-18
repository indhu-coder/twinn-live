"""Admin lockdown: ADMIN_PASSWORD-only admin, never the demo password.

The demo seller/buyer password ships in the mobile app for
quick-fill, so admin@twinn.live must never share it on the public
hosted backend. With a usable ADMIN_PASSWORD the admin is synced
to it; without one an existing admin is locked (deactivated,
de-admined, random password) and a missing one is not created.
"""

import logging

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.auth import DEMO_PASSWORD, hash_password, verify_password
from app.demo_reset import (
    DEMO_ADMIN_EMAIL,
    DEMO_BUYER_EMAIL,
    DEMO_SELLER_EMAIL,
    reset_demo_database,
    sync_admin_account,
)
from app.models import Base, User

# Test-only values, not real credentials.
ENV_ADMIN_PASSWORD = "test-admin-password-123"
SHORT_ADMIN_PASSWORD = "Sh0rt!x"


@pytest_asyncio.fixture
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    yield factory
    await engine.dispose()


async def _get_user(session_factory, email):
    async with session_factory() as session:
        return await session.scalar(select(User).where(User.email == email))


@pytest.mark.asyncio
async def test_admin_created_only_from_env_password(session_factory):
    async with session_factory() as session:
        admin, status = await sync_admin_account(
            session, {"ADMIN_PASSWORD": ENV_ADMIN_PASSWORD}
        )
        await session.commit()
    assert status == "active"
    assert admin.is_admin is True
    assert admin.is_active is True
    assert verify_password(ENV_ADMIN_PASSWORD, admin.password_hash)
    assert not verify_password(DEMO_PASSWORD, admin.password_hash)


@pytest.mark.asyncio
async def test_admin_password_rotates_with_env(session_factory):
    async with session_factory() as session:
        session.add(User(
            email=DEMO_ADMIN_EMAIL, display_name="ShopOn Admin",
            password_hash=hash_password(DEMO_PASSWORD),
            is_admin=True, is_active=True,
        ))
        await session.commit()
    async with session_factory() as session:
        admin, status = await sync_admin_account(
            session, {"ADMIN_PASSWORD": ENV_ADMIN_PASSWORD}
        )
        await session.commit()
    assert status == "active"
    assert verify_password(ENV_ADMIN_PASSWORD, admin.password_hash)
    assert not verify_password(DEMO_PASSWORD, admin.password_hash)


@pytest.mark.asyncio
async def test_existing_admin_locked_without_env(session_factory):
    old_hash = hash_password(DEMO_PASSWORD)
    async with session_factory() as session:
        session.add(User(
            email=DEMO_ADMIN_EMAIL, display_name="ShopOn Admin",
            password_hash=old_hash, is_admin=True, is_active=True,
        ))
        await session.commit()
    async with session_factory() as session:
        admin, status = await sync_admin_account(session, {})
        await session.commit()
    assert status == "locked"
    assert admin.is_admin is False
    assert admin.is_active is False
    assert admin.password_hash != old_hash
    assert not verify_password(DEMO_PASSWORD, admin.password_hash)


@pytest.mark.asyncio
async def test_no_admin_created_without_env(session_factory):
    async with session_factory() as session:
        admin, status = await sync_admin_account(session, {})
        await session.commit()
    assert status == "absent"
    assert admin is None
    assert await _get_user(session_factory, DEMO_ADMIN_EMAIL) is None


@pytest.mark.asyncio
async def test_too_short_admin_password_treated_as_unset(
    session_factory, caplog
):
    # Includes the demo password itself: it is under the minimum,
    # so pasting it into ADMIN_PASSWORD cannot re-enable the hole.
    for value in (SHORT_ADMIN_PASSWORD, DEMO_PASSWORD):
        with caplog.at_level(logging.WARNING):
            async with session_factory() as session:
                admin, status = await sync_admin_account(
                    session, {"ADMIN_PASSWORD": value}
                )
                await session.commit()
        assert status == "absent"
        assert admin is None
        assert value not in caplog.text


@pytest.mark.asyncio
async def test_demo_reset_seeds_seller_buyer_and_env_admin(
    session_factory, monkeypatch
):
    monkeypatch.setenv("ADMIN_PASSWORD", ENV_ADMIN_PASSWORD)
    async with session_factory() as session:
        summary = await reset_demo_database(session)
        await session.commit()
    assert summary["admin_status"] == "active"
    seller = await _get_user(session_factory, DEMO_SELLER_EMAIL)
    buyer = await _get_user(session_factory, DEMO_BUYER_EMAIL)
    admin = await _get_user(session_factory, DEMO_ADMIN_EMAIL)
    assert verify_password(DEMO_PASSWORD, seller.password_hash)
    assert verify_password(DEMO_PASSWORD, buyer.password_hash)
    assert admin.is_admin is True and admin.is_active is True
    assert verify_password(ENV_ADMIN_PASSWORD, admin.password_hash)
    assert not verify_password(DEMO_PASSWORD, admin.password_hash)


@pytest.mark.asyncio
async def test_demo_reset_without_env_locks_admin_keeps_demo_accounts(
    session_factory, monkeypatch
):
    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    # Pre-existing hosted state: admin on the demo password.
    async with session_factory() as session:
        session.add(User(
            email=DEMO_ADMIN_EMAIL, display_name="ShopOn Admin",
            password_hash=hash_password(DEMO_PASSWORD),
            is_admin=True, is_active=True,
        ))
        await session.commit()
    async with session_factory() as session:
        summary = await reset_demo_database(session)
        await session.commit()
    assert summary["admin_status"] == "locked"
    seller = await _get_user(session_factory, DEMO_SELLER_EMAIL)
    buyer = await _get_user(session_factory, DEMO_BUYER_EMAIL)
    admin = await _get_user(session_factory, DEMO_ADMIN_EMAIL)
    assert seller.is_active and buyer.is_active
    assert verify_password(DEMO_PASSWORD, seller.password_hash)
    assert verify_password(DEMO_PASSWORD, buyer.password_hash)
    assert admin.is_admin is False
    assert admin.is_active is False
    assert not verify_password(DEMO_PASSWORD, admin.password_hash)
