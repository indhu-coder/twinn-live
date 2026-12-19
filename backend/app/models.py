import enum
import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CHAR,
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    user: Mapped[User] = relationship(back_populates="seller_profile")
    shows: Mapped[list["Show"]] = relationship(back_populates="seller")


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

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    show_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("shows.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    image_url: Mapped[str | None] = mapped_column(String(2048))
    starting_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    min_increment: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=Decimal("1.00")
    )
    weight: Mapped[Decimal] = mapped_column(Numeric(10, 3), default=Decimal("0.000"))
    queue_position: Mapped[int] = mapped_column(Integer, default=0)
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
    __table_args__ = (
        UniqueConstraint("auction_item_id", name="uq_order_items_auction_item"),
    )

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("orders.id", ondelete="CASCADE"), index=True
    )
    auction_item_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT")
    )
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    order: Mapped[Order] = relationship(back_populates="items")
    auction_item: Mapped[AuctionItem] = relationship(back_populates="order_item")


class EscrowLedger(Base):
    __tablename__ = "escrow_ledger"
    __table_args__ = (
        UniqueConstraint("auction_item_id", name="uq_escrow_ledger_auction_item"),
    )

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
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT")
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
    auction_item_id: Mapped[uuid.UUID] = mapped_column(
        GUID(), ForeignKey("auction_items.id", ondelete="RESTRICT"), unique=True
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
