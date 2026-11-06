from alembic import context
from sqlalchemy import engine_from_config, pool

import app.models  # noqa: F401  (registers tables)
from app.core.config import get_settings
from app.db.base import Base

config = context.config
config.set_main_option("sqlalchemy.url", get_settings().database_url)
target_metadata = Base.metadata


def include_object(obj, name, type_, reflected, compare_to):
    # PostGIS / tiger geocoder tables are not ours
    if type_ == "table" and reflected and compare_to is None:
        return False
    return True


def run_offline() -> None:
    context.configure(url=config.get_main_option("sqlalchemy.url"), target_metadata=target_metadata, literal_binds=True,
                      include_object=include_object)
    with context.begin_transaction():
        context.run_migrations()


def run_online() -> None:
    engine = engine_from_config(config.get_section(config.config_ini_section, {}), prefix="sqlalchemy.", poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, include_object=include_object)
        with context.begin_transaction():
            context.run_migrations()


def run_sqlite() -> None:
    """The migrations are PostgreSQL DDL; a SQLite database gets its schema from the models instead."""
    from app.db.session import engine
    from app.db.sqlite_support import ensure_schema

    ensure_schema(engine)


if get_settings().database_url.startswith("sqlite"):
    run_sqlite()
elif context.is_offline_mode():
    run_offline()
else:
    run_online()
