"""Add payment methods, capture idempotency, and escrow breakdowns.

Revision ID: 0002_payments
Revises: 0001_initial
Create Date: 2026-12-10
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from app.models import GUID

revision: str = "0002_payments"
down_revision: Union[str, None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    escrow_status = sa.Enum("HELD", "RELEASED", "REFUNDED", name="escrow_status")
    escrow_status.create(op.get_bind(), checkfirst=True)

    op.add_column(
        "shows",
        sa.Column("currency", sa.String(length=3), server_default="USD", nullable=False),
    )
    op.add_column(
        "orders",
        sa.Column("currency", sa.String(length=3), server_default="USD", nullable=False),
    )
    op.add_column(
        "escrow_ledger",
        sa.Column("platform_commission", sa.Numeric(12, 2), server_default="0.00", nullable=False),
    )
    op.add_column(
        "escrow_ledger",
        sa.Column("seller_net", sa.Numeric(12, 2), server_default="0.00", nullable=False),
    )
    op.add_column(
        "escrow_ledger",
        sa.Column("status", escrow_status, server_default="HELD", nullable=False),
    )
    op.add_column(
        "escrow_ledger",
        sa.Column(
            "auction_item_id",
            GUID(),
            sa.ForeignKey("auction_items.id", ondelete="RESTRICT"),
            nullable=True,
        ),
    )
    op.create_unique_constraint(
        "uq_escrow_ledger_auction_item", "escrow_ledger", ["auction_item_id"]
    )

    op.create_table(
        "payment_methods",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("user_id", GUID(), nullable=False),
        sa.Column("provider", sa.String(length=20), nullable=False),
        sa.Column("provider_customer_id", sa.String(length=255), nullable=False),
        sa.Column("provider_payment_method_id", sa.String(length=255), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("verified", sa.Boolean(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "provider", "provider_payment_method_id", name="uq_payment_method_provider_ref"
        ),
    )
    op.create_index("ix_payment_methods_user_id", "payment_methods", ["user_id"], unique=False)

    op.create_table(
        "payment_captures",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("auction_item_id", GUID(), nullable=False),
        sa.Column("winner_id", GUID(), nullable=False),
        sa.Column("payment_method_id", GUID(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=255), nullable=False),
        sa.Column("provider", sa.String(length=20), nullable=False),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("provider_payment_id", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["auction_item_id"], ["auction_items.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["payment_method_id"], ["payment_methods.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["winner_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("auction_item_id"),
        sa.UniqueConstraint("idempotency_key"),
    )
    op.create_index("ix_payment_captures_winner_id", "payment_captures", ["winner_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_payment_captures_winner_id", table_name="payment_captures")
    op.drop_table("payment_captures")
    op.drop_index("ix_payment_methods_user_id", table_name="payment_methods")
    op.drop_table("payment_methods")
    op.drop_constraint("uq_escrow_ledger_auction_item", "escrow_ledger", type_="unique")
    op.drop_column("escrow_ledger", "auction_item_id")
    op.drop_column("escrow_ledger", "status")
    op.drop_column("escrow_ledger", "seller_net")
    op.drop_column("escrow_ledger", "platform_commission")
    op.drop_column("orders", "currency")
    op.drop_column("shows", "currency")
    sa.Enum(name="escrow_status").drop(op.get_bind(), checkfirst=True)
