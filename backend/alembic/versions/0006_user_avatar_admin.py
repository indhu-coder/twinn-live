"""Add avatar_url and is_admin to users.

Revision ID: 0006_user_avatar_admin
Revises: 0005_auction_item_image_url
Create Date: 2026-12-17
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_user_avatar_admin"
down_revision: Union[str, None] = "0005_auction_item_image_url"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users", sa.Column("avatar_url", sa.String(length=2048), nullable=True)
    )
    op.add_column(
        "users",
        sa.Column(
            "is_admin",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "is_admin")
    op.drop_column("users", "avatar_url")
