"""Add account sections: username/bio/cover/notification prefs + addresses.

Revision ID: 0008_account_sections
Revises: 0007_notifications_follows
Create Date: 2026-12-19
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from app.models import GUID

revision: str = "0008_account_sections"
down_revision: Union[str, None] = "0007_notifications_follows"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _guid():
    return GUID()


def upgrade() -> None:
    # Nullable: existing accounts keep working and fall back to the
    # email prefix as their username in the API payload until they
    # pick a real handle.
    op.add_column("users", sa.Column("username", sa.String(length=30), nullable=True))
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.add_column("users", sa.Column("bio", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("cover_url", sa.String(length=2048), nullable=True))
    op.add_column("users", sa.Column("notification_prefs", sa.Text(), nullable=True))
    op.create_table(
        "user_addresses",
        sa.Column("id", _guid(), nullable=False),
        sa.Column("user_id", _guid(), nullable=False),
        sa.Column("full_name", sa.String(length=160), nullable=False),
        sa.Column("country", sa.String(length=80), nullable=False),
        sa.Column("line1", sa.String(length=255), nullable=False),
        sa.Column("line2", sa.String(length=255), nullable=True),
        sa.Column("city", sa.String(length=120), nullable=False),
        sa.Column("state", sa.String(length=120), nullable=False),
        sa.Column("postal_code", sa.String(length=32), nullable=False),
        sa.Column(
            "is_default_shipping", sa.Boolean(),
            server_default=sa.false(), nullable=False,
        ),
        sa.Column(
            "is_return", sa.Boolean(),
            server_default=sa.false(), nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True),
            server_default=sa.func.now(), nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_user_addresses_user_id", "user_addresses", ["user_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_user_addresses_user_id", table_name="user_addresses")
    op.drop_table("user_addresses")
    op.drop_column("users", "notification_prefs")
    op.drop_column("users", "cover_url")
    op.drop_column("users", "bio")
    op.drop_index("ix_users_username", table_name="users")
    op.drop_column("users", "username")
