"""Add image_url to auction items.

Revision ID: 0005_auction_item_image_url
Revises: 0004_user_password_hash
Create Date: 2026-12-14
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_auction_item_image_url"
down_revision: Union[str, None] = "0004_user_password_hash"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "auction_items",
        sa.Column("image_url", sa.String(length=2048), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("auction_items", "image_url")
