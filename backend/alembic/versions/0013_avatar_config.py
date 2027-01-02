"""Seller-created AI avatar character config (v1.0.23)."""
from alembic import op
import sqlalchemy as sa

revision = "0013_avatar_config"
down_revision = "0012_listing_youtube"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("avatar_config", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("users", "avatar_config")
