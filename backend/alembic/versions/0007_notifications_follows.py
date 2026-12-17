"""Add phone/notification prefs, follows, notification log, live claim.

Revision ID: 0007_notifications_follows
Revises: 0006_user_avatar_admin
Create Date: 2026-12-17
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from app.models import GUID

revision: str = "0007_notifications_follows"
down_revision: Union[str, None] = "0006_user_avatar_admin"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _guid():
    return GUID()


def upgrade() -> None:
    op.add_column("users", sa.Column("phone", sa.String(length=32), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "notify_email_live", sa.Boolean(), nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "notify_sms_live", sa.Boolean(), nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "shows",
        sa.Column("live_notified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "seller_follows",
        sa.Column("follower_id", _guid(), nullable=False),
        sa.Column("seller_id", _guid(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True),
            server_default=sa.func.now(), nullable=False,
        ),
        sa.ForeignKeyConstraint(["follower_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["seller_id"], ["seller_profiles.user_id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("follower_id", "seller_id"),
    )
    op.create_index("ix_seller_follows_seller_id", "seller_follows", ["seller_id"])
    op.create_table(
        "notification_logs",
        sa.Column("id", _guid(), nullable=False),
        sa.Column("show_id", _guid(), nullable=True),
        sa.Column("recipient_id", _guid(), nullable=True),
        sa.Column("channel", sa.String(length=16), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("destination_masked", sa.String(length=160), nullable=True),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("dedupe_key", sa.String(length=255), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True),
            server_default=sa.func.now(), nullable=False,
        ),
        sa.ForeignKeyConstraint(["show_id"], ["shows.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["recipient_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("dedupe_key"),
    )
    op.create_index("ix_notification_logs_show_id", "notification_logs", ["show_id"])
    op.create_index(
        "ix_notification_logs_recipient_id", "notification_logs", ["recipient_id"]
    )
    op.create_index(
        "ix_notification_logs_created_at", "notification_logs", ["created_at"]
    )


def downgrade() -> None:
    op.drop_table("notification_logs")
    op.drop_table("seller_follows")
    op.drop_column("shows", "live_notified_at")
    op.drop_column("users", "notify_sms_live")
    op.drop_column("users", "notify_email_live")
    op.drop_column("users", "phone")
