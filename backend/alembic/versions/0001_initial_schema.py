"""Create the initial marketplace schema.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-10
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from app.models import GUID

revision: str = "0001_initial"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    kyc_status = sa.Enum(
        "PENDING", "APPROVED", "REJECTED", name="kyc_status", create_type=False
    )
    show_status = sa.Enum(
        "SCHEDULED", "LIVE", "ENDED", "CANCELLED", name="show_status", create_type=False
    )
    item_status = sa.Enum(
        "DRAFT", "ACTIVE", "SOLD", "UNSOLD", name="auction_item_status", create_type=False
    )
    order_status = sa.Enum(
        "PENDING", "PAID", "CANCELLED", "REFUNDED", name="order_status", create_type=False
    )
    escrow_entry_type = sa.Enum(
        "HOLD", "RELEASE", "REFUND", name="escrow_entry_type", create_type=False
    )
    bind = op.get_bind()
    for enum_type in (kyc_status, show_status, item_status, order_status, escrow_entry_type):
        enum_type.create(bind, checkfirst=True)

    op.create_table(
        "users",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("display_name", sa.String(length=120), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "seller_profiles",
        sa.Column("user_id", GUID(), nullable=False),
        sa.Column("store_name", sa.String(length=160), nullable=False),
        sa.Column("kyc_status", kyc_status, nullable=False),
        sa.Column("payout_account_id", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
        sa.UniqueConstraint("payout_account_id"),
        sa.UniqueConstraint("store_name"),
    )

    op.create_table(
        "shows",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("seller_id", GUID(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", show_status, nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["seller_id"], ["seller_profiles.user_id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_shows_seller_id", "shows", ["seller_id"], unique=False)

    op.create_table(
        "auction_items",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("show_id", GUID(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("starting_price", sa.Numeric(12, 2), nullable=False),
        sa.Column("reserve_price", sa.Numeric(12, 2), nullable=True),
        sa.Column("status", item_status, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["show_id"], ["shows.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_auction_items_show_id", "auction_items", ["show_id"], unique=False)

    op.create_table(
        "bids",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("item_id", GUID(), nullable=False),
        sa.Column("bidder_id", GUID(), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["bidder_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["item_id"], ["auction_items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_bids_item_created_at", "bids", ["item_id", "created_at"], unique=False)

    op.create_table(
        "orders",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("buyer_id", GUID(), nullable=False),
        sa.Column("show_id", GUID(), nullable=False),
        sa.Column("status", order_status, nullable=False),
        sa.Column("total_amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["buyer_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["show_id"], ["shows.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("buyer_id", "show_id", name="uq_orders_buyer_show"),
    )

    op.create_table(
        "order_items",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("order_id", GUID(), nullable=False),
        sa.Column("auction_item_id", GUID(), nullable=False),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["auction_item_id"], ["auction_items.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("auction_item_id", name="uq_order_items_auction_item"),
    )
    op.create_index("ix_order_items_order_id", "order_items", ["order_id"], unique=False)

    op.create_table(
        "escrow_ledger",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("order_id", GUID(), nullable=False),
        sa.Column("entry_type", escrow_entry_type, nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("idempotency_key", sa.String(length=255), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("idempotency_key"),
    )
    op.create_index("ix_escrow_ledger_order_id", "escrow_ledger", ["order_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_escrow_ledger_order_id", table_name="escrow_ledger")
    op.drop_table("escrow_ledger")
    op.drop_index("ix_order_items_order_id", table_name="order_items")
    op.drop_table("order_items")
    op.drop_table("orders")
    op.drop_index("ix_bids_item_created_at", table_name="bids")
    op.drop_table("bids")
    op.drop_index("ix_auction_items_show_id", table_name="auction_items")
    op.drop_table("auction_items")
    op.drop_index("ix_shows_seller_id", table_name="shows")
    op.drop_table("shows")
    op.drop_table("seller_profiles")
    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")
    bind = op.get_bind()
    for enum_name in (
        "escrow_entry_type",
        "order_status",
        "auction_item_status",
        "show_status",
        "kyc_status",
    ):
        sa.Enum(name=enum_name).drop(bind, checkfirst=True)
