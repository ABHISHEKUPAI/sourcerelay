"""
SQLAlchemy 2.0 engine, session management, and schema initialization.

Why `pool_pre_ping=True` and `expire_on_commit=False`:
- `pool_pre_ping=True` prevents stale-connection errors after container restarts.
- `expire_on_commit=False` lets FastAPI/LangGraph handlers serialize ORM
  objects safely into Pydantic schemas right after `db.commit()`.
"""

from collections.abc import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Shared declarative base for all SourceRelay ORM models."""


settings = get_settings()

engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    future=True,
)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped SQLAlchemy session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_db_connection() -> bool:
    """Return True if PostgreSQL responds to `SELECT 1`, False otherwise."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


def init_db() -> None:
    """
    Create extensions and all relational tables idempotently.

    Note: We import `app.db.models` inside the function so SQLAlchemy registers
    every table on `Base.metadata` without circular import issues.
    """
    import app.db.models  # noqa: F401

    # Try enabling pgvector if installed in the Postgres image; Phase 5 also
    # supports JSONB/in-memory cosine retrieval when pgvector is absent.
    try:
        with engine.begin() as conn:
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    except Exception:
        pass

    Base.metadata.create_all(bind=engine)

    # Lightweight idempotent column migrations for existing local databases.
    migrations = [
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE CASCADE",
        "ALTER TABLE suppliers ALTER COLUMN stated_moq DROP NOT NULL",
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS credibility_profile JSONB NOT NULL DEFAULT '{}'::jsonb",
        "ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS spec_version INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS is_revision BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS superseded_by_id UUID",
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS discovery_channel VARCHAR(64)",
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS source_url VARCHAR(500)",
    ]
    for ddl in migrations:
        try:
            with engine.begin() as conn:
                conn.execute(text(ddl))
        except Exception:
            pass
