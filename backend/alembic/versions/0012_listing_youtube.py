"""Recorded YouTube product video per listing (v1.0.19)."""
from alembic import op
import sqlalchemy as sa

revision = "0012_listing_youtube"
down_revision = "0011_seller_categories"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "auction_items",
        sa.Column("youtube_url", sa.String(length=255), nullable=True),
    )


def downgrade():
    op.drop_column("auction_items", "youtube_url")
