"""Seller-studio listings + shipping: listing types, quantity,
condition/category, per-listing shipping profile, seller shipping
defaults, and order shipping snapshot/status.

Revision ID: 0009_seller_studio_listings_shipping
Revises: 0008_account_sections
Create Date: 2026-12-19

Notes:
- listing_type / shipping_paid_by / shipping_status are plain
  strings with check constraints, not Postgres enum types, so the
  vocabulary can grow without an enum-type migration and SQLite
  behaves the same as Postgres.
- The one-row-per-item unique constraints on order_items,
  escrow_ledger and payment_captures are dropped (replaced by
  indexes): a buy_now listing with quantity > 1, or a repeat
  giveaway award, legitimately produces several order lines,
  escrow holds and captures for one item. Idempotency keys stay
  unique and remain the dedupe guard for settlement/purchases.
- Existing rows backfill as auction listings, quantity 1,
  sort_order = queue_position, weight_grams from the legacy
  kilogram `weight` column, orders shipping_status 'pending'.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0009_seller_studio_listings_shipping"
down_revision: Union[str, None] = "0008_account_sections"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _drop_unique_on(table: str, column: str) -> None:
    """Drop the single-column unique constraint on `column`.

    The payment_captures one was created unnamed in 0002, so its
    name is database-generated; discover it instead of guessing.
    """
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    names = [
        constraint["name"]
        for constraint in inspector.get_unique_constraints(table)
        if constraint["column_names"] == [column] and constraint["name"]
    ]
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table(table) as batch:
            for name in names:
                batch.drop_constraint(name, type_="unique")
    else:
        for name in names:
            op.drop_constraint(name, table, type_="unique")


def _check(table: str, name: str, condition: str) -> None:
    if op.get_bind().dialect.name == "sqlite":
        with op.batch_alter_table(table) as batch:
            batch.create_check_constraint(name, condition)
    else:
        op.create_check_constraint(name, table, condition)


def _drop_check(table: str, name: str) -> None:
    if op.get_bind().dialect.name == "sqlite":
        with op.batch_alter_table(table) as batch:
            batch.drop_constraint(name, type_="check")
    else:
        op.drop_constraint(name, table, type_="check")


def upgrade() -> None:
    # --- Seller shipping defaults ---------------------------------
    op.add_column(
        "seller_profiles",
        sa.Column(
            "shipping_profile_name", sa.String(length=80),
            server_default="Standard", nullable=False,
        ),
    )
    op.add_column(
        "seller_profiles",
        sa.Column(
            "shipping_weight_grams", sa.Integer(),
            server_default="500", nullable=False,
        ),
    )
    op.add_column(
        "seller_profiles",
        sa.Column(
            "shipping_cost_cents", sa.Integer(),
            server_default="0", nullable=False,
        ),
    )
    op.add_column(
        "seller_profiles",
        sa.Column(
            "shipping_paid_by", sa.String(length=8),
            server_default="buyer", nullable=False,
        ),
    )
    op.add_column(
        "seller_profiles",
        sa.Column(
            "dispatch_days", sa.Integer(),
            server_default="2", nullable=False,
        ),
    )
    op.add_column(
        "seller_profiles",
        sa.Column("carrier", sa.String(length=80), nullable=True),
    )
    _check(
        "seller_profiles", "ck_seller_profiles_shipping_paid_by",
        "shipping_paid_by IN ('buyer', 'seller', 'free')",
    )
    _check(
        "seller_profiles", "ck_seller_profiles_shipping_nonnegative",
        "shipping_weight_grams >= 0 AND shipping_cost_cents >= 0 "
        "AND dispatch_days >= 0",
    )

    # --- Listing fields on auction_items --------------------------
    op.add_column(
        "auction_items",
        sa.Column(
            "listing_type", sa.String(length=16),
            server_default="auction", nullable=False,
        ),
    )
    op.create_index(
        "ix_auction_items_listing_type", "auction_items", ["listing_type"]
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "quantity", sa.Integer(), server_default="1", nullable=False
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column("condition", sa.String(length=40), nullable=True),
    )
    op.add_column(
        "auction_items",
        sa.Column("category", sa.String(length=80), nullable=True),
    )
    op.add_column(
        "auction_items",
        sa.Column("shipping_profile_name", sa.String(length=80), nullable=True),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "weight_grams", sa.Integer(), server_default="0", nullable=False
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "shipping_cost_cents", sa.Integer(),
            server_default="0", nullable=False,
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "shipping_paid_by", sa.String(length=8),
            server_default="buyer", nullable=False,
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "giveaway_followers_only", sa.Boolean(),
            server_default=sa.false(), nullable=False,
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "sort_order", sa.Integer(), server_default="0", nullable=False
        ),
    )
    # Backfill queue order + grams from the legacy kg weight.
    op.execute(
        "UPDATE auction_items SET sort_order = queue_position, "
        "weight_grams = CAST(ROUND(weight * 1000) AS INTEGER)"
    )
    _check(
        "auction_items", "ck_auction_items_listing_type",
        "listing_type IN ('auction', 'buy_now', 'giveaway')",
    )
    _check(
        "auction_items", "ck_auction_items_shipping_paid_by",
        "shipping_paid_by IN ('buyer', 'seller', 'free')",
    )
    _check(
        "auction_items", "ck_auction_items_listing_nonnegative",
        "quantity >= 0 AND weight_grams >= 0 AND shipping_cost_cents >= 0",
    )

    # --- Order shipping snapshot / status -------------------------
    op.add_column(
        "orders",
        sa.Column(
            "shipping_status", sa.String(length=16),
            server_default="pending", nullable=False,
        ),
    )
    op.add_column(
        "orders",
        sa.Column(
            "shipping_cost_cents", sa.Integer(),
            server_default="0", nullable=False,
        ),
    )
    op.add_column(
        "orders",
        sa.Column("shipping_paid_by", sa.String(length=8), nullable=True),
    )
    op.add_column(
        "orders",
        sa.Column(
            "shipped_at", sa.DateTime(timezone=True), nullable=True
        ),
    )
    _check(
        "orders", "ck_orders_shipping_status",
        "shipping_status IN "
        "('pending', 'label_created', 'shipped', 'delivered')",
    )
    _check(
        "orders", "ck_orders_shipping_paid_by",
        "shipping_paid_by IS NULL OR shipping_paid_by IN "
        "('buyer', 'seller', 'free')",
    )
    _check(
        "orders", "ck_orders_shipping_cost_nonnegative",
        "shipping_cost_cents >= 0",
    )

    # --- Order lines: quantity + per-line shipping snapshot -------
    op.add_column(
        "order_items",
        sa.Column(
            "quantity", sa.Integer(), server_default="1", nullable=False
        ),
    )
    op.add_column(
        "order_items",
        sa.Column(
            "shipping_cost_cents", sa.Integer(),
            server_default="0", nullable=False,
        ),
    )

    # --- Repeat lines/holds/captures per item ---------------------
    _drop_unique_on("order_items", "auction_item_id")
    op.create_index(
        "ix_order_items_auction_item_id", "order_items", ["auction_item_id"]
    )
    _drop_unique_on("escrow_ledger", "auction_item_id")
    op.create_index(
        "ix_escrow_ledger_auction_item_id",
        "escrow_ledger",
        ["auction_item_id"],
    )
    _drop_unique_on("payment_captures", "auction_item_id")
    op.create_index(
        "ix_payment_captures_auction_item_id",
        "payment_captures",
        ["auction_item_id"],
    )


def downgrade() -> None:
    # Re-adding the unique constraints fails if repeat buy_now /
    # giveaway lines were created under 0009; delete those first.
    op.drop_index(
        "ix_payment_captures_auction_item_id", table_name="payment_captures"
    )
    op.create_unique_constraint(
        "uq_payment_captures_auction_item", "payment_captures",
        ["auction_item_id"],
    )
    op.drop_index(
        "ix_escrow_ledger_auction_item_id", table_name="escrow_ledger"
    )
    op.create_unique_constraint(
        "uq_escrow_ledger_auction_item", "escrow_ledger",
        ["auction_item_id"],
    )
    op.drop_index(
        "ix_order_items_auction_item_id", table_name="order_items"
    )
    op.create_unique_constraint(
        "uq_order_items_auction_item", "order_items", ["auction_item_id"]
    )

    op.drop_column("order_items", "shipping_cost_cents")
    op.drop_column("order_items", "quantity")

    _drop_check("orders", "ck_orders_shipping_cost_nonnegative")
    _drop_check("orders", "ck_orders_shipping_paid_by")
    _drop_check("orders", "ck_orders_shipping_status")
    op.drop_column("orders", "shipped_at")
    op.drop_column("orders", "shipping_paid_by")
    op.drop_column("orders", "shipping_cost_cents")
    op.drop_column("orders", "shipping_status")

    _drop_check("auction_items", "ck_auction_items_listing_nonnegative")
    _drop_check("auction_items", "ck_auction_items_shipping_paid_by")
    _drop_check("auction_items", "ck_auction_items_listing_type")
    op.drop_column("auction_items", "sort_order")
    op.drop_column("auction_items", "giveaway_followers_only")
    op.drop_column("auction_items", "shipping_paid_by")
    op.drop_column("auction_items", "shipping_cost_cents")
    op.drop_column("auction_items", "weight_grams")
    op.drop_column("auction_items", "shipping_profile_name")
    op.drop_column("auction_items", "category")
    op.drop_column("auction_items", "condition")
    op.drop_column("auction_items", "quantity")
    op.drop_index(
        "ix_auction_items_listing_type", table_name="auction_items"
    )
    op.drop_column("auction_items", "listing_type")

    _drop_check(
        "seller_profiles", "ck_seller_profiles_shipping_nonnegative"
    )
    _drop_check("seller_profiles", "ck_seller_profiles_shipping_paid_by")
    op.drop_column("seller_profiles", "carrier")
    op.drop_column("seller_profiles", "dispatch_days")
    op.drop_column("seller_profiles", "shipping_paid_by")
    op.drop_column("seller_profiles", "shipping_cost_cents")
    op.drop_column("seller_profiles", "shipping_weight_grams")
    op.drop_column("seller_profiles", "shipping_profile_name")
