"""Add auction increments, item weights, and shipping tracking.

Revision ID: 0003_seller_show_management
Revises: 0002_payments
Create Date: 2026-12-10
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_seller_show_management"
down_revision: Union[str, None] = "0002_payments"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "auction_items",
        sa.Column(
            "min_increment",
            sa.Numeric(12, 2),
            server_default="1.00",
            nullable=False,
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "weight",
            sa.Numeric(10, 3),
            server_default="0.000",
            nullable=False,
        ),
    )
    op.add_column(
        "auction_items",
        sa.Column(
            "queue_position",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
    )
    op.add_column(
        "orders",
        sa.Column("shipping_tracking_id", sa.String(length=80), nullable=True),
    )
    op.create_unique_constraint(
        "uq_orders_shipping_tracking_id", "orders", ["shipping_tracking_id"]
    )


def downgrade() -> None:
    op.drop_constraint(
        "uq_orders_shipping_tracking_id", "orders", type_="unique"
    )
    op.drop_column("orders", "shipping_tracking_id")
    op.drop_column("auction_items", "queue_position")
    op.drop_column("auction_items", "weight")
    op.drop_column("auction_items", "min_increment")
