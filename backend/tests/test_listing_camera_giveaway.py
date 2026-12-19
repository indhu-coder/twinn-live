import base64, uuid
import pytest, pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.models import Base, SellerProfile, User
from app.shows import AuctionItemInput, ListingImageUploadRequest, upload_listing_image

@pytest_asyncio.fixture
async def session_factory():
    engine=create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as c: await c.run_sync(Base.metadata.create_all)
    f=async_sessionmaker(engine,expire_on_commit=False); yield f; await engine.dispose()

def test_uploaded_listing_image_url_and_duration():
    item=AuctionItemInput(title="Prize",listing_type="giveaway",image_url="/uploads/listings/x.jpg",giveaway_duration_seconds=120)
    assert item.image_url.startswith("/uploads/listings/")
    assert item.giveaway_duration_seconds==120

@pytest.mark.asyncio
async def test_seller_uploads_listing_photo(session_factory,tmp_path,monkeypatch):
    import app.shows as shows
    monkeypatch.setattr(shows,"LISTING_UPLOAD_DIR",tmp_path)
    seller_id=uuid.uuid4()
    async with session_factory() as s:
        s.add_all([User(id=seller_id,email="s@test",display_name="S",is_active=True),SellerProfile(user_id=seller_id,store_name="S")]);await s.commit()
    png=b"\x89PNG\r\n\x1a\n"+b"0"*20
    async with session_factory() as s:
        result=await upload_listing_image(ListingImageUploadRequest(content_type="image/png",data_base64=base64.b64encode(png).decode()),user={"sub":str(seller_id)},db=s)
    assert result["image_url"].startswith("/uploads/listings/")
    assert list(tmp_path.iterdir())

@pytest.mark.asyncio
async def test_upload_rejects_fake_image(session_factory,tmp_path,monkeypatch):
    import app.shows as shows
    monkeypatch.setattr(shows,"LISTING_UPLOAD_DIR",tmp_path)
    seller_id=uuid.uuid4()
    async with session_factory() as s:
        s.add_all([User(id=seller_id,email="s@test",display_name="S",is_active=True),SellerProfile(user_id=seller_id,store_name="S")]);await s.commit()
    async with session_factory() as s:
        with pytest.raises(HTTPException):
            await upload_listing_image(ListingImageUploadRequest(content_type="image/png",data_base64=base64.b64encode(b"notimage").decode()),user={"sub":str(seller_id)},db=s)
