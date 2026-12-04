from __future__ import annotations

from typing import Any

from app.db.oracle import acquire_connection


REQUIRED_SCHEMA_MIGRATION = "004"


class DatabaseSchemaOutdatedError(RuntimeError):
    pass


async def verify_database_schema() -> None:
    async with acquire_connection() as connection:
        await verify_database_schema_for_connection(connection)


async def verify_database_schema_for_connection(connection: Any) -> None:
    cursor = connection.cursor()
    await cursor.execute(
        "select count(*) from user_tables where table_name = :table_name",
        {"table_name": "TK_SCHEMA_MIGRATIONS"},
    )
    row = await cursor.fetchone()
    if not row or int(row[0]) == 0:
        raise DatabaseSchemaOutdatedError(
            "Trusted Knowledge database schema is not initialized. "
            "Run scripts/database/oracle/install.sql before starting the backend."
        )

    await cursor.execute(
        "select count(*) from tk_schema_migrations where migration_id = :migration_id",
        {"migration_id": REQUIRED_SCHEMA_MIGRATION},
    )
    row = await cursor.fetchone()
    if not row or int(row[0]) == 0:
        raise DatabaseSchemaOutdatedError(
            f"Trusted Knowledge database schema is outdated. Required migration: {REQUIRED_SCHEMA_MIGRATION}. "
            "Run scripts/database/oracle/install.sql before starting the backend."
        )
