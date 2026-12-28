"""Seller custom categories (v1.0.14).

Sample categories are suggestions only; sellers create their own
(Books, Toys, Jewellery...). One row per seller + normalized name.
"""
from alembic import op
import sqlalchemy as sa

from app.models import GUID

revision = "0011_seller_categories"
down_revision = "0010_listing_camera_giveaway"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "seller_categories",
        sa.Column("id", GUID(), nullable=False),
        sa.Column("seller_id", GUID(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("name_key", sa.String(length=40), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True),
            server_default=sa.func.now(), nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["seller_id"], ["seller_profiles.user_id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "seller_id", "name_key", name="uq_seller_categories_seller_name"
        ),
    )
    op.create_index(
        "ix_seller_categories_seller_id", "seller_categories", ["seller_id"]
    )
    op.create_index(
        "ix_seller_categories_name_key", "seller_categories", ["name_key"]
    )


def downgrade():
    op.drop_index("ix_seller_categories_name_key", table_name="seller_categories")
    op.drop_index("ix_seller_categories_seller_id", table_name="seller_categories")
    op.drop_table("seller_categories")
