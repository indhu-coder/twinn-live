"""Listing camera uploads + giveaway timer duration."""
from alembic import op
import sqlalchemy as sa
revision="0010_listing_camera_giveaway"
down_revision="0009_seller_studio_listings_shipping"
branch_labels=None
depends_on=None
def upgrade():
    op.add_column("auction_items", sa.Column("giveaway_duration_seconds", sa.Integer(), nullable=False, server_default="60"))
    op.add_column("auction_items", sa.Column("image_urls", sa.Text(), nullable=True))
    op.add_column("auction_items", sa.Column("giveaway_eligibility", sa.String(length=16), nullable=False, server_default="everyone"))
def downgrade():
    op.drop_column("auction_items", "giveaway_eligibility")
    op.drop_column("auction_items", "image_urls")
    op.drop_column("auction_items", "giveaway_duration_seconds")
