from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import DATABASE_CONNECT_ARGS, DATABASE_URL

engine = create_async_engine(
    DATABASE_URL, pool_pre_ping=True, connect_args=DATABASE_CONNECT_ARGS
)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False)
