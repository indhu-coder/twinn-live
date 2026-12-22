"""Full refresh of the seeded demo show — and only the demo show.

Re-running the demo seed used to reset the demo items to DRAFT while
leaving old orders, escrow/capture rows, giveaway items and every
Redis auction/settlement record behind. The gallery then showed
sold / settlement-pending ghosts and the demo looked broken even
though the items were draft again.

This module is the single reset implementation shared by
``scripts.seed_demo`` and ``POST /api/shows/demo-show/reset``. It is
scoped strictly to the seeded demo seller (``seller@twinn.live``) and
their ``Friday Collectibles Drop`` show: no other show, user, order
or Redis key is touched.
"""

import json
import logging
import os
import secrets
from datetime import datetime, timezone
from decimal import Decimal

from app.redis_client import create_async_redis
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import DEMO_PASSWORD, hash_password
from app.models import (
    AuctionItem,
    AuctionItemStatus,
    Bid,
    EscrowLedger,
    KycStatus,
    Order,
    OrderItem,
    PaymentCapture,
    PaymentMethod,
    SellerFollow,
    SellerProfile,
    Show,
    ShowStatus,
    User,
)

logger = logging.getLogger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
DEMO_SELLER_EMAIL = "seller@twinn.live"
DEMO_BUYER_EMAIL = "buyer@twinn.live"
DEMO_ADMIN_EMAIL = "admin@twinn.live"
# Seeded demo profile pictures (stock portraits; replace in Account).
DEMO_SELLER_AVATAR = "https://i.pravatar.cc/200?img=12"
DEMO_BUYER_AVATAR = "https://i.pravatar.cc/200?img=32"
DEMO_ADMIN_AVATAR = "https://i.pravatar.cc/200?img=5"
DEMO_SHOW_TITLE = "Friday Collectibles Drop"

# The admin account is NOT a demo account: its password comes only
# from the ADMIN_PASSWORD environment variable (Railway Variables
# hosted, backend/.env locally — never committed, never printed or
# logged). The demo seller/buyer password ships in the mobile app
# for quick-fill, so the admin must never share it: anyone with the
# APK could otherwise log in as admin on the public backend.
ADMIN_PASSWORD_ENV = "ADMIN_PASSWORD"
ADMIN_PASSWORD_MIN_LENGTH = 10

# Sixteen demo items: every displayed category (Collectibles,
# Sneakers, Watches, Fashion, Electronics) has at least three
# products, so category tiles are real and the buyer vertical feed
# has next products to scroll through full-length. Tuple shape is
# (title, starting_price, min_increment, image_url, description,
# category); the first four fields keep their historical positions.
# Images are
# stock demo photos (Unsplash-sourced) — replace them with real
# product photos via the Seller Studio image URL when scheduling a
# real show.
DEMO_ITEM_SPECS = (
    (
        "Vintage Trading Card #1",
        Decimal("500.00"),
        Decimal("50.00"),
        "https://borro.com/wp-content/uploads/2021/11/"
        "mick-haupt-XAJCcCt8udI-unsplash-1.jpg",
        "Near-mint vintage trading card in a protective sleeve, sharp "
        "corners and bright colours. A classic starter piece for any "
        "collectibles shelf — card and sleeve included.",
        "Collectibles",
    ),
    (
        "Limited Edition Figure #2",
        Decimal("1000.00"),
        Decimal("100.00"),
        "https://toynado.ca/cdn/shop/files/E0600_4_1024x1024.webp"
        "?v=1772621886",
        "Limited-edition collectible figure with detailed paintwork "
        "and display base. Small production run, so it rarely comes "
        "up for auction — figure and base included.",
        "Collectibles",
    ),
    (
        "Signed Baseball Glove #3",
        Decimal("1500.00"),
        Decimal("100.00"),
        "https://www.thewilliamsgroup.org/app/smush-webp/2026/02/"
        "benjamin-hershey-qegSxvH9U9Y-unsplash-copy-2048x1928.jpg.webp",
        "Well-kept leather baseball glove with a signed pocket and "
        "beautiful game-worn patina. Display-ready memorabilia for a "
        "sports corner — glove only, ball not included.",
        "Collectibles",
    ),
    (
        "Retro Game Console #4",
        Decimal("2500.00"),
        Decimal("100.00"),
        "https://images.unsplash.com/photo-1550745165-9bc0b252726f"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Retro game console in working order with that unmistakable "
        "80s/90s arcade feel. Perfect nostalgia piece for a game "
        "room — console as pictured.",
        "Electronics",
    ),
    (
        "First Edition Comic #5",
        Decimal("750.00"),
        Decimal("50.00"),
        "https://cdn.movieguide.org/wp-content/uploads/2024/10/"
        "janos-venczak-EmDe2QylecI-unsplash.jpg",
        "First-edition comic with vibrant cover art, bagged and "
        "boarded to keep it crisp. A key issue collectors look for — "
        "comic with protective bag and board included.",
        "Collectibles",
    ),
    (
        "Nike Air Zoom Sneakers #6",
        Decimal("4999.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1542291026-7eec264c27ff"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Nike Air Zoom sneakers in UK 9, brand new and unworn with "
        "original box and tags. Lightweight knit upper with responsive "
        "Air cushioning — authenticity checked, ready to ship.",
        "Sneakers",
    ),
    (
        "Luxury Chronograph Watch #7",
        Decimal("9999.00"),
        Decimal("500.00"),
        "https://images.unsplash.com/photo-1523170335258-f5ed11844a49"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Luxury chronograph watch with a polished steel case, "
        "sapphire-style glass and leather strap, serviced and keeping "
        "accurate time. A statement piece for any wrist — watch and "
        "presentation box included.",
        "Watches",
    ),
    (
        "Designer Leather Handbag #8",
        Decimal("6499.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1584917865442-de89df76afd3"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Designer leather handbag in excellent condition with clean "
        "lining, sturdy handles and gold-tone hardware. Roomy enough "
        "for daily essentials — handbag with dust bag included.",
        "Fashion",
    ),
    (
        "Wireless Noise-Cancelling Headphones #9",
        Decimal("3999.00"),
        Decimal("100.00"),
        "https://images.unsplash.com/photo-1505740420928-5e560c06d30e"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Wireless over-ear headphones with active noise cancelling, "
        "plush ear cushions and long battery life, tested and fully "
        "working. Great for music and calls — headphones, charging "
        "cable and carry case included.",
        "Electronics",
    ),
    (
        "Vintage Film Camera #10",
        Decimal("5499.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Vintage 35mm film camera with a clean lens, smooth shutter "
        "and that classic mechanical feel photographers love. A "
        "beautiful shelf piece that still shoots — camera body and "
        "strap included, film not included.",
        "Electronics",
    ),
    (
        "Adidas Ultra Boost Sneakers #11",
        Decimal("5999.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1600185365483-26d7a4cc7519"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Adidas Ultra Boost sneakers in UK 8, lightly worn once "
        "indoors with clean soles and original box. Responsive "
        "Boost cushioning with a breathable knit upper — ready "
        "for daily runs or street wear.",
        "Sneakers",
    ),
    (
        "Jordan Retro High Sneakers #12",
        Decimal("8999.00"),
        Decimal("500.00"),
        "https://images.unsplash.com/photo-1595950653106-6c9ebd614d3a"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Jordan Retro High sneakers in UK 9, deadstock condition "
        "with crisp leather, intact stitching and original box. "
        "A collector favourite colourway that rarely stays "
        "available for long.",
        "Sneakers",
    ),
    (
        "Minimalist Steel Watch #13",
        Decimal("4499.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1524805444758-089113d48a6d"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Minimalist steel watch with a clean white dial, slim "
        "case and mesh strap, new battery fitted and keeping "
        "accurate time. Understated everyday piece — watch and "
        "gift box included.",
        "Watches",
    ),
    (
        "Classic Leather Strap Watch #14",
        Decimal("6999.00"),
        Decimal("250.00"),
        "https://images.unsplash.com/photo-1522312346375-d1a52e2b99b3"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Classic dress watch with a sunburst dial, polished case "
        "and genuine leather strap showing minimal wear. Serviced "
        "recently and running well — watch and presentation box "
        "included.",
        "Watches",
    ),
    (
        "Structured Tote Handbag #15",
        Decimal("3999.00"),
        Decimal("100.00"),
        "https://images.unsplash.com/photo-1548036328-c9fa89d128fa"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Structured tote handbag in excellent condition with a "
        "clean interior, magnetic closure and detachable pouch. "
        "Fits a laptop and daily essentials — handbag with dust "
        "bag included.",
        "Fashion",
    ),
    (
        "Leather Biker Jacket #16",
        Decimal("7999.00"),
        Decimal("500.00"),
        "https://images.unsplash.com/photo-1551028719-00167b16eac5"
        "?fit=crop&w=800&q=80&fm=jpg",
        "Leather biker jacket in size M, broken in beautifully "
        "with smooth zips, quilted shoulders and a clean lining. "
        "A timeless layer that pairs with everything — jacket "
        "only, as pictured.",
        "Fashion",
    ),
)


async def _get_or_create_user(
    session: AsyncSession, email: str, display_name: str
) -> User:
    user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(
            email=email,
            display_name=display_name,
            password_hash=hash_password(DEMO_PASSWORD),
            is_active=True,
        )
        session.add(user)
        await session.flush()
    else:
        user.display_name = display_name
        user.password_hash = hash_password(DEMO_PASSWORD)
        user.is_active = True
    return user


def _admin_password_from_env(environ=None) -> str | None:
    """ADMIN_PASSWORD if usable, else None. Never logs the value.

    A too-short value is treated as unset (with a warning) rather
    than seeding a weak admin password; the minimum also rejects
    the demo seller/buyer password if it is ever pasted here.
    """
    env = os.environ if environ is None else environ
    password = env.get(ADMIN_PASSWORD_ENV)
    if not password or not password.strip():
        return None
    if len(password) < ADMIN_PASSWORD_MIN_LENGTH:
        logger.warning(
            "%s is set but shorter than %d characters; treating it "
            "as unset and locking the admin account. Set a longer "
            "password and restart.",
            ADMIN_PASSWORD_ENV,
            ADMIN_PASSWORD_MIN_LENGTH,
        )
        return None
    return password


async def sync_admin_account(
    session: AsyncSession, environ=None
) -> tuple[User | None, str]:
    """Sync admin@twinn.live with ADMIN_PASSWORD. Flush only.

    With a usable ADMIN_PASSWORD: the admin exists, is active and
    is_admin, with that password (so rotating the variable and
    restarting rotates the login). Without one: no usable admin is
    left behind — an existing admin row is deactivated, stripped
    of is_admin and given a random unknown password hash, and a
    missing one is not created. There is no known-password
    fallback anywhere.

    Returns (admin user or None, status) where status is
    "active" | "locked" | "absent" — safe to log/report; the
    password itself never is. Shared by demo seeding/reset and by
    the startup bootstrap (app.bootstrap), which runs it on every
    container start independent of AUTO_SEED_DEMO.
    """
    password = _admin_password_from_env(environ)
    admin = await session.scalar(
        select(User).where(User.email == DEMO_ADMIN_EMAIL)
    )
    if password is not None:
        if admin is None:
            admin = User(
                email=DEMO_ADMIN_EMAIL,
                display_name="ShopOn Admin",
                avatar_url=DEMO_ADMIN_AVATAR,
            )
            session.add(admin)
        admin.password_hash = hash_password(password)
        admin.is_admin = True
        admin.is_active = True
        if not admin.avatar_url:
            admin.avatar_url = DEMO_ADMIN_AVATAR
        await session.flush()
        return admin, "active"
    if admin is None:
        logger.warning(
            "%s not set: no admin account created. Set %s and "
            "restart to enable admin login.",
            ADMIN_PASSWORD_ENV,
            ADMIN_PASSWORD_ENV,
        )
        return None, "absent"
    admin.is_admin = False
    admin.is_active = False
    admin.password_hash = hash_password(secrets.token_urlsafe(32))
    await session.flush()
    logger.warning(
        "%s not set: existing admin account locked "
        "(deactivated, admin flag removed, password randomized). "
        "Set %s and restart to re-enable admin login.",
        ADMIN_PASSWORD_ENV,
        ADMIN_PASSWORD_ENV,
    )
    return admin, "locked"


async def _ensure_demo_accounts(
    session: AsyncSession,
) -> tuple[User, User, str]:
    """Demo seller (approved) + demo buyer (payment) + admin sync.

    Seller/buyer keep the shared demo password (it ships in the
    app for quick-fill). The admin does not: it is synced from
    ADMIN_PASSWORD only, and locked/absent without one — see
    sync_admin_account. Seeded avatars are only set when empty, so
    a picture the user uploaded in Account survives a demo reset.
    Returns (seller, buyer, admin_status).
    """
    seller = await _get_or_create_user(
        session, DEMO_SELLER_EMAIL, "Twinn Demo Seller"
    )
    buyer = await _get_or_create_user(
        session, DEMO_BUYER_EMAIL, "Twinn Demo Buyer"
    )
    _admin, admin_status = await sync_admin_account(session)
    for user, avatar in (
        (seller, DEMO_SELLER_AVATAR),
        (buyer, DEMO_BUYER_AVATAR),
    ):
        if not user.avatar_url:
            user.avatar_url = avatar

    seller_profile = await session.get(SellerProfile, seller.id)
    if seller_profile is None:
        session.add(
            SellerProfile(
                user_id=seller.id,
                store_name="Twinn Demo Store",
                kyc_status=KycStatus.APPROVED,
            )
        )
        await session.flush()
    else:
        seller_profile.kyc_status = KycStatus.APPROVED

    # Demo buyer follows demo seller so go-live notifications have a
    # follower out of the box (email on by default).
    if await session.get(SellerFollow, (buyer.id, seller.id)) is None:
        session.add(SellerFollow(follower_id=buyer.id, seller_id=seller.id))
        await session.flush()

    payment_method = await session.scalar(
        select(PaymentMethod).where(
            PaymentMethod.provider == "razorpay",
            PaymentMethod.provider_payment_method_id == "pay_demo_twinn_buyer",
        )
    )
    if payment_method is not None and payment_method.user_id != buyer.id:
        raise ValueError(
            "The demo Razorpay payment method is already linked to another user"
        )
    if payment_method is None:
        session.add(
            PaymentMethod(
                user_id=buyer.id,
                provider="razorpay",
                provider_customer_id="cus_demo_twinn_buyer",
                provider_payment_method_id="pay_demo_twinn_buyer",
                currency="INR",
                verified=True,
                is_default=True,
                verified_at=datetime.now(timezone.utc),
            )
        )
    else:
        payment_method.provider_customer_id = "cus_demo_twinn_buyer"
        payment_method.currency = "INR"
        payment_method.verified = True
        payment_method.is_default = True
        payment_method.verified_at = datetime.now(timezone.utc)
    return seller, buyer, admin_status


async def reset_demo_database(session: AsyncSession) -> dict:
    """Reset demo rows inside the caller's transaction (flush only).

    Deletes every order/escrow/capture/bid belonging to the demo
    show, removes non-spec items (giveaways/extras/duplicates),
    resets the spec items to DRAFT with image + description,
    and returns the show to SCHEDULED with no ended_at.
    """
    seller, buyer, admin_status = await _ensure_demo_accounts(session)

    show = await session.scalar(
        select(Show).where(
            Show.seller_id == seller.id,
            Show.title == DEMO_SHOW_TITLE,
        )
    )
    if show is None:
        show = Show(
            seller_id=seller.id,
            title=DEMO_SHOW_TITLE,
            description="Category: Collectibles",
            status=ShowStatus.SCHEDULED,
            currency="INR",
        )
        session.add(show)
        await session.flush()

    # Every item currently in the demo show, spec or extra. Their ids
    # scope all deletes below, so nothing outside this show is touched.
    existing_items = list(
        (
            await session.scalars(
                select(AuctionItem)
                .where(AuctionItem.show_id == show.id)
                .order_by(AuctionItem.queue_position, AuctionItem.created_at)
            )
        ).all()
    )
    all_item_ids = [item.id for item in existing_items]
    demo_order_ids = list(
        (
            await session.scalars(
                select(Order.id).where(Order.show_id == show.id)
            )
        ).all()
    )

    counts = {
        "escrow_deleted": 0,
        "captures_deleted": 0,
        "order_items_deleted": 0,
        "orders_deleted": 0,
        "bids_deleted": 0,
        "extra_items_deleted": 0,
    }
    if all_item_ids or demo_order_ids:
        # FK order: escrow/captures/order-items reference orders and
        # items; orders reference the show; bids reference items.
        result = await session.execute(
            delete(EscrowLedger).where(
                EscrowLedger.order_id.in_(demo_order_ids)
                | EscrowLedger.auction_item_id.in_(all_item_ids)
            )
        )
        counts["escrow_deleted"] = result.rowcount or 0
        if all_item_ids:
            result = await session.execute(
                delete(PaymentCapture).where(
                    PaymentCapture.auction_item_id.in_(all_item_ids)
                )
            )
            counts["captures_deleted"] = result.rowcount or 0
        result = await session.execute(
            delete(OrderItem).where(
                OrderItem.order_id.in_(demo_order_ids)
                | OrderItem.auction_item_id.in_(all_item_ids)
            )
        )
        counts["order_items_deleted"] = result.rowcount or 0
        if demo_order_ids:
            result = await session.execute(
                delete(Order).where(Order.id.in_(demo_order_ids))
            )
            counts["orders_deleted"] = result.rowcount or 0
        if all_item_ids:
            result = await session.execute(
                delete(Bid).where(Bid.item_id.in_(all_item_ids))
            )
            counts["bids_deleted"] = result.rowcount or 0

    # Keep one row per spec title; delete giveaways/extras/duplicates.
    spec_titles = [spec[0] for spec in DEMO_ITEM_SPECS]
    kept_by_title: dict[str, AuctionItem] = {}
    extra_ids = []
    for item in existing_items:
        if item.title in spec_titles and item.title not in kept_by_title:
            kept_by_title[item.title] = item
        else:
            extra_ids.append(item.id)
    if extra_ids:
        result = await session.execute(
            delete(AuctionItem).where(AuctionItem.id.in_(extra_ids))
        )
        counts["extra_items_deleted"] = result.rowcount or 0

    item_ids = []
    for position, (
        title,
        starting_price,
        min_increment,
        image_url,
        description,
        category,
    ) in enumerate(DEMO_ITEM_SPECS):
        item = kept_by_title.get(title)
        if item is None:
            item = AuctionItem(show_id=show.id, title=title)
            session.add(item)
        item.description = description
        item.category = category
        item.image_url = image_url
        item.starting_price = starting_price
        item.min_increment = min_increment
        item.weight = Decimal("0.250")
        item.weight_grams = 250
        item.queue_position = position
        item.sort_order = position
        item.listing_type = "auction"
        item.quantity = 1
        item.giveaway_followers_only = False
        item.reserve_price = None
        item.status = AuctionItemStatus.DRAFT
        await session.flush()
        item_ids.append(item.id)

    show.status = ShowStatus.SCHEDULED
    show.currency = "INR"
    show.description = "Category: Collectibles"
    show.starts_at = None
    show.ended_at = None
    show.live_notified_at = None
    await session.flush()

    return {
        "show_id": str(show.id),
        "seller_id": str(seller.id),
        "buyer_id": str(buyer.id),
        "item_ids": [str(item_id) for item_id in item_ids],
        # Ids that existed before the reset (incl. deleted extras):
        # their Redis settlement records must be cleared too.
        "previous_item_ids": [str(item_id) for item_id in all_item_ids],
        "items_reset": len(item_ids),
        # "active" | "locked" | "absent" — never the password.
        "admin_status": admin_status,
        **counts,
    }


async def reset_demo_redis(
    redis, *, show_id, buyer_id, item_ids
) -> bool:
    """Clear every Redis record for the demo show; re-arm buyer flag.

    Best-effort: returns False (DB reset still stands) when Redis is
    unavailable, so the caller can warn instead of failing the reset.
    """
    owns_redis = redis is None
    if owns_redis:
        redis = create_async_redis()
    try:
        keys = [
            f"auction:{show_id}",
            f"show:{show_id}:presence",
            f"auction:settlement-lock:{show_id}",
        ]
        for item_id in item_ids:
            keys.append(f"settlement:{item_id}")
            keys.append(f"auction:settlement-lock:item:{item_id}")
        await redis.delete(*keys)
        await redis.zrem("auction:expirations", str(show_id))
        # place_bid.lua requires this flag for the demo buyer.
        await redis.set(f"buyer:payment-verified:{buyer_id}", "1")
        # Tell any connected live room to drop its frozen/sold state
        # and re-read the refreshed gallery.
        publish = getattr(redis, "publish", None)
        if publish is not None:
            await publish(
                f"auction:{show_id}:updates",
                json.dumps(
                    {"type": "DEMO_RESET", "show_id": str(show_id)},
                    separators=(",", ":"),
                ),
            )
        return True
    except Exception:
        logger.exception(
            "Demo DB reset succeeded but Redis cleanup failed for show %s",
            show_id,
        )
        return False
    finally:
        if owns_redis:
            await redis.aclose()


async def set_payment_verified_flag(buyer_id, redis=None) -> bool:
    """Set the Redis flag place_bid.lua requires for the demo buyer.

    Returns False (with a warning) instead of failing when Redis is
    unavailable. Kept for the seed script's historical import path.
    """
    owns_redis = redis is None
    if owns_redis:
        redis = create_async_redis()
    try:
        await redis.set(f"buyer:payment-verified:{buyer_id}", "1")
        return True
    except Exception as exc:  # Redis down: DB seed is still valid.
        print(
            "WARNING: could not set Redis payment-verified flag for the "
            f"demo buyer ({exc}). Bidding will be rejected until Redis is "
            "running and the demo is refreshed (seed or Reset demo show)."
        )
        return False
    finally:
        if owns_redis:
            await redis.aclose()


async def reset_demo_show(session: AsyncSession, redis=None) -> dict:
    """Full demo refresh: DB transaction, then Redis cleanup.

    Returns a summary dict (counts + redis_cleared) for the seed
    script and the reset API response.
    """
    if session.in_transaction():
        # API path: the auth lookup already autobegan a transaction.
        summary = await reset_demo_database(session)
        await session.commit()
    else:
        async with session.begin():
            summary = await reset_demo_database(session)
    redis_item_ids = list(
        dict.fromkeys(summary["previous_item_ids"] + summary["item_ids"])
    )
    summary["redis_cleared"] = await reset_demo_redis(
        redis,
        show_id=summary["show_id"],
        buyer_id=summary["buyer_id"],
        item_ids=redis_item_ids,
    )
    return summary
