import enum
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CHAR,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
    false,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class GUID(TypeDecorator):
    impl = CHAR
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(UUID(as_uuid=True))
        return dialect.type_descriptor(CHAR(36))

    def process_bind_param(self, value, dialect):
        if value is None:
            return value
        if dialect.name == "postgresql":
            return value if isinstance(value, uuid.UUID) else uuid.UUID(value)
        return str(value if isinstance(value, uuid.UUID) else uuid.UUID(value))

    def process_result_value(self, value, dialect):
        if value is None or isinstance(value, uuid.UUID):
            return value
        return uuid.UUID(value)


class Base(DeclarativeBase):
    pass


class KycStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class ShowStatus(str, enum.Enum):
    SCHEDULED = "scheduled"
    LIVE = "live"
    ENDED = "ended"
    CANCELLED = "cancelled"


class AuctionItemStatus(str, enum.Enum):
    DRAFT = "draft"
    ACTIVE = "active"
    SOLD = "sold"
    UNSOLD = "unsold"


class OrderStatus(str, enum.Enum):
    PENDING = "pending"
    PAID = "paid"
    CANCELLED = "cancelled"
    REFUNDED = "refunded"


class ListingType(str, enum.Enum):
    """How a show listing is sold (0009 seller-studio listings).

    Stored as a plain string + check constraint (not a Postgres
    enum) so adding a type later needs no enum-type migration and
    SQLite tests behave identically.
    """

    AUCTION = "auction"
    BUY_NOW = "buy_now"
    GIVEAWAY = "giveaway"


class ShippingPaidBy(str, enum.Enum):
    BUYER = "buyer"
    SELLER = "seller"
    FREE = "free"


class ShippingStatus(str, enum.Enum):
    PENDING = "pending"
    LABEL_CREATED = "label_created"
    SHIPPED = "shipped"
    DELIVERED = "delivered"


class EscrowEntryType(str, enum.Enum):
    HOLD = "hold"
    RELEASE = "release"
    REFUND = "refund"


class EscrowStatus(str, enum.Enum):
    HELD = "held"
    RELEASED = "released"
    REFUNDED = "refunded"


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(120))
    # Public handle (@username). Nullable: accounts created before
    # 0008 (and anyone who has not picked one) fall back to the email
    # prefix in the API payload. Stored lowercase, validated in auth.
    username: Mapped[str | None] = mapped_column(
        String(30), unique=True, nullable=True, index=True
    )
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    cover_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    # JSON object of notification toggles (allowlisted keys, bool
    # values; validated/parsed in app.auth). Text so it works the
    # same on Postgres and SQLite without a JSONB migration split.
    notification_prefs: Mapped[str | None] = mapped_column(Text, nullable=True)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    # JSON config of the seller-created AI avatar character
    # (colors/hair style/name from their photo; photo not shown).
    avatar_config: Mapped[str | None] = mapped_column(Text, nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    notify_email_live: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true()
    )
    notify_sms_live: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    is_admin: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    seller_profile: Mapped["SellerProfile | None"] = relationship(back_populates="user")
    bids: Mapped[list["Bid"]] = relationship(back_populates="bidder")
    orders: Mapped[list["Order"]] = relationship(back_populates="buyer")
    payment_methods: Mapped[list["PaymentMethod"]] = relationship(back_populates="user")
    addresses: Mapped[list["UserAddress"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class UserAddress(Base):
    """A saved shipping / return address for an account.

    At most one row per user has is_default_shipping set; that
    invariant is maintained by app.account (clearing the previous
    default on create, promoting the oldest remaining address when
    the default is deleted), not by a partial unique index, so it
    behaves identically on Postgres and SQLite.
    """

    __tablename__ = "user_addresses"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    full_name: Mapped[str] = mapped_column(String(160))
    country: Mapped[str] = mapped_column(String(80))
    line1: Mapped[str] = mapped_column(String(255))
    line2: Mapped[str | None] = mapped_column(String(255), nullable=True)
    city: Mapped[str] = mapped_column(String(120))
    state: Mapped[str] = mapped_column(String(120))
    postal_code: Mapped[str] = mapped_column(String(32))
    is_default_shipping: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    is_return: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    user: Mapped[User] = relationship(back_populates="addresses")


class SellerProfile(Base):
    __tablename__ = "seller_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    store_name: Mapped[str] = mapped_column(String(160), unique=True)
    kyc_status: Mapped[KycStatus] = mapped_column(
        Enum(KycStatus, name="kyc_status"), default=KycStatus.PENDING
    )
    payout_account_id: Mapped[str | None] = mapped_column(String(255), unique=True)
    # Seller shipping defaults (0009): new listings copy these unless
    # the listing overrides them. Cost is minor units (cents/paise)
    # of the show currency; paid_by decides who is charged it.
    shipping_profile_name: Mapped[str] = mapped_column(
        String(80), default="Standard", server_default="Standard"
    )
    shipping_weight_grams: Mapped[int] = mapped_column(
        Integer, default=500, server_default="500"
    )
    shipping_cost_cents: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    shipping_paid_by: Mapped[str] = mapped_column(
        String(8), default=ShippingPaidBy.BUYER.value,
        server_default=ShippingPaidBy.BUYER.value,
    )
    dispatch_days: Mapped[int] = mapped_column(
        Integer, default=2, server_default="2"
    )
    carrier: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "shipping_paid_by IN ('buyer', 'seller', 'free')",
            name="ck_seller_profiles_shipping_paid_by",
        ),
        CheckConstraint(
            "shipping_weight_grams >= 0 AND shipping_cost_cents >= 0 "
            "AND dispatch_days >= 0",
            name="ck_seller_profiles_shipping_nonnegative",
        ),
    )

    user: Mapped[User] = relationship(back_populates="seller_profile")
    shows: Mapped[list["Show"]] = relationship(back_populates="seller")
    categories: Mapped[list["SellerCategory"]] = relationship(
        back_populates="seller", cascade="all, delete-orphan"
    )


class SellerCategory(Base):
    """A category a seller created (v1.0.14).

    Sample categories are starting suggestions only, not a limit:
    sellers add their own (Books, Toys, Jewellery, Plants...).
    name_key is the lowercase dedupe key, unique per seller, so
    "books" / "BOOKS" / "Books" are one category. Listings keep
    the display name in auction_items.category; buyer tabs are
    derived from products, so an empty custom category never
    creates a dead tab.
    """

    __tablename__ = "seller_categories"
    __table_args__ = (
        UniqueConstraint(
            "seller_id", "name_key", name="uq_seller_categories_seller_name"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        GUID(), primary_key=True, default=uuid.uuid4
    )
    seller_id: Mapped[uuid.UUID] = mapped_column(
        GUID(),
        ForeignKey("seller_profiles.user_id", ondelete="CASCADE"),
        index=True,
    )
    name: Mapped[str] = mapped_column(String(40))
    name_key: Mapped[str] = mapped_column(String(40), index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    seller: Mapped[SellerProfile] = relationship(back_populates="categories")


class Show(Base):
    __tablename__ = "shows"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    seller_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("seller_profiles.user_id", ondelete="RESTRICT"), index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[ShowStatus] = mapped_column(
        Enum(ShowStatus, name="show_status"), default=ShowStatus.SCHEDULED
    )
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Set atomically when go-live notifications are claimed for this
    # run of the show; demo reset clears it so the next run notifies
    # again. Pins after the first never re-notify.
    live_notified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    seller: Mapped[SellerProfile] = relationship(back_populates="shows")
    items: Mapped[list["AuctionItem"]] = relationship(back_populates="show")
    orders: Mapped[list["Order"]] = relationship(back_populates="show")


class AuctionItem(Base):
    __tablename__ = "auction_items"
    __table_args__ = (
        CheckConstraint(
            "listing_type IN ('auction', 'buy_now', 'giveaway')",
            name="ck_auction_items_listing_type",
        ),
        CheckConstraint(
            "shipping_paid_by IN ('buyer', 'seller', 'free')",
            name="ck_auction_items_shipping_paid_by",
        ),
        CheckConstraint(
            "quantity >= 0 AND weight_grams >= 0 "
            "AND shipping_cost_cents >= 0",
            name="ck_auction_items_listing_nonnegative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    show_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("shows.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    image_url: Mapped[str | None] = mapped_column(String(2048))
    image_urls: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Optional recorded product video (seller YouTube link, canonical watch URL).
    youtube_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    starting_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    min_increment: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=Decimal("1.00")
    )
    weight: Mapped[Decimal] = mapped_column(Numeric(10, 3), default=Decimal("0.000"))
    queue_position: Mapped[int] = mapped_column(Integer, default=0)
    # Seller-studio listing fields (0009). starting_price is the
    # auction start, the Buy It Now price, or 0 for a giveaway.
    # quantity is units still available (buy_now/giveaway decrement
    # on each sale/award; auctions sell one unit). sort_order is
    # the seller-arranged queue order, kept in sync with the older
    # queue_position column on every write.
    listing_type: Mapped[str] = mapped_column(
        String(16), default=ListingType.AUCTION.value,
        server_default=ListingType.AUCTION.value, index=True,
    )
    quantity: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1"
    )
    condition: Mapped[str | None] = mapped_column(String(40), nullable=True)
    category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    shipping_profile_name: Mapped[str | None] = mapped_column(
        String(80), nullable=True
    )
    weight_grams: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    shipping_cost_cents: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    shipping_paid_by: Mapped[str] = mapped_column(
        String(8), default=ShippingPaidBy.BUYER.value,
        server_default=ShippingPaidBy.BUYER.value,
    )
    giveaway_followers_only: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    giveaway_duration_seconds: Mapped[int] = mapped_column(
        Integer, default=60, server_default="60"
    )
    giveaway_eligibility: Mapped[str] = mapped_column(
        String(16), default="everyone", server_default="everyone"
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    reserve_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    status: Mapped[AuctionItemStatus] = mapped_column(
        Enum(AuctionItemStatus, name="auction_item_status"),
        default=AuctionItemStatus.DRAFT,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    show: Mapped[Show] = relationship(back_populates="items")
    bids: Mapped[list["Bid"]] = relationship(back_populates="item")
    order_item: Mapped["OrderItem | None"] = relationship(back_populates="auction_item")


class Bid(Base):
    __tablename__ = "bids"
    __table_args__ = (Index("ix_bids_item_created_at", "item_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    item_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="CASCADE")
    )
    bidder_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="RESTRICT")
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    item: Mapped[AuctionItem] = relationship(back_populates="bids")
    bidder: Mapped[User] = relationship(back_populates="bids")


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("buyer_id", "show_id", name="uq_orders_buyer_show"),
        UniqueConstraint(
            "shipping_tracking_id", name="uq_orders_shipping_tracking_id"
        ),
        CheckConstraint(
            "shipping_status IN "
            "('pending', 'label_created', 'shipped', 'delivered')",
            name="ck_orders_shipping_status",
        ),
        CheckConstraint(
            "shipping_paid_by IS NULL OR shipping_paid_by IN "
            "('buyer', 'seller', 'free')",
            name="ck_orders_shipping_paid_by",
        ),
        CheckConstraint(
            "shipping_cost_cents >= 0",
            name="ck_orders_shipping_cost_nonnegative",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    buyer_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="RESTRICT")
    )
    show_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("shows.id", ondelete="RESTRICT")
    )
    status: Mapped[OrderStatus] = mapped_column(
        Enum(OrderStatus, name="order_status"), default=OrderStatus.PENDING
    )
    total_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    shipping_tracking_id: Mapped[str | None] = mapped_column(String(80))
    # Shipping snapshot (0009): cost accumulated from the order
    # lines at sale time (later listing edits never rewrite it),
    # who pays it, and fulfilment state. shipping_status moves
    # pending -> label_created -> shipped -> delivered.
    shipping_status: Mapped[str] = mapped_column(
        String(16), default=ShippingStatus.PENDING.value,
        server_default=ShippingStatus.PENDING.value,
    )
    shipping_cost_cents: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    shipping_paid_by: Mapped[str | None] = mapped_column(
        String(8), nullable=True
    )
    shipped_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    buyer: Mapped[User] = relationship(back_populates="orders")
    show: Mapped[Show] = relationship(back_populates="orders")
    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan"
    )
    escrow_entries: Mapped[list["EscrowLedger"]] = relationship(back_populates="order")


class OrderItem(Base):
    __tablename__ = "order_items"
    # No unique constraint on auction_item_id since 0009: a
    # buy_now listing with quantity > 1 (or a repeat giveaway
    # award) legitimately produces several lines for one item.
    # Auction settlement stays idempotent via its capture/escrow
    # idempotency keys, not via this table.

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("orders.id", ondelete="CASCADE"), index=True
    )
    auction_item_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT"), index=True
    )
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    quantity: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1"
    )
    # Per-line shipping snapshot (minor units) at sale time.
    shipping_cost_cents: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    order: Mapped[Order] = relationship(back_populates="items")
    auction_item: Mapped[AuctionItem] = relationship(back_populates="order_item")


class EscrowLedger(Base):
    __tablename__ = "escrow_ledger"
    # auction_item_id is indexed, not unique, since 0009: repeat
    # buy_now purchases of one listing each hold escrow. The
    # idempotency_key stays unique and is the dedupe guard.

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("orders.id", ondelete="RESTRICT"), index=True
    )
    entry_type: Mapped[EscrowEntryType] = mapped_column(
        Enum(EscrowEntryType, name="escrow_entry_type")
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    platform_commission: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    seller_net: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"))
    status: Mapped[EscrowStatus] = mapped_column(
        Enum(EscrowStatus, name="escrow_status"), default=EscrowStatus.HELD
    )
    auction_item_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT"), index=True
    )
    idempotency_key: Mapped[str] = mapped_column(String(255), unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    order: Mapped[Order] = relationship(back_populates="escrow_entries")


class PaymentMethod(Base):
    __tablename__ = "payment_methods"
    __table_args__ = (
        UniqueConstraint("provider", "provider_payment_method_id", name="uq_payment_method_provider_ref"),
    )

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str] = mapped_column(String(20))
    provider_customer_id: Mapped[str] = mapped_column(String(255))
    provider_payment_method_id: Mapped[str] = mapped_column(String(255))
    currency: Mapped[str] = mapped_column(String(3))
    verified: Mapped[bool] = mapped_column(default=False)
    is_default: Mapped[bool] = mapped_column(default=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    user: Mapped[User] = relationship(back_populates="payment_methods")


class PaymentCapture(Base):
    __tablename__ = "payment_captures"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    # Indexed, not unique, since 0009 (repeat buy_now captures for
    # one listing); idempotency_key below remains the dedupe guard.
    auction_item_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT"), index=True
    )
    winner_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    payment_method_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("payment_methods.id", ondelete="RESTRICT")
    )
    idempotency_key: Mapped[str] = mapped_column(String(255), unique=True)
    provider: Mapped[str] = mapped_column(String(20))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3))
    status: Mapped[str] = mapped_column(String(20), default="processing")
    provider_payment_id: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SellerFollow(Base):
    """A user following a seller for go-live notifications."""

    __tablename__ = "seller_follows"

    follower_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    seller_id: Mapped[uuid.UUID] = mapped_column(
        GUID(),
        ForeignKey("seller_profiles.user_id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class NotificationLog(Base):
    """One attempted/skipped notification, for admin + debugging.

    Destination is stored masked (never full email/phone in admin UI
    beyond what the account itself shows). dedupe_key is unique so a
    retried dispatch cannot double-send for the same go-live.
    """

    __tablename__ = "notification_logs"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    show_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("shows.id", ondelete="CASCADE"), index=True
    )
    recipient_id: Mapped[uuid.UUID | None] = mapped_column(
        GUID(), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    channel: Mapped[str] = mapped_column(String(16))  # email | sms
    kind: Mapped[str] = mapped_column(String(32))  # follower_live | seller_live
    status: Mapped[str] = mapped_column(String(16))  # sent | skipped | failed
    destination_masked: Mapped[str | None] = mapped_column(String(160))
    detail: Mapped[str | None] = mapped_column(Text)
    dedupe_key: Mapped[str | None] = mapped_column(String(255), unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
