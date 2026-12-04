import unittest

from tests.support import prepare_backend_imports

prepare_backend_imports()

from app.db.schema import DatabaseSchemaOutdatedError, verify_database_schema_for_connection


class FakeCursor:
    def __init__(self, rows: list[tuple[int]]) -> None:
        self.rows = list(rows)
        self.executed: list[tuple[str, dict]] = []

    async def execute(self, sql: str, params: dict) -> None:
        self.executed.append((sql, params))

    async def fetchone(self):
        return self.rows.pop(0)


class FakeConnection:
    def __init__(self, rows: list[tuple[int]]) -> None:
        self._cursor = FakeCursor(rows)

    def cursor(self) -> FakeCursor:
        return self._cursor


class DatabaseSchemaTests(unittest.IsolatedAsyncioTestCase):
    async def test_missing_migration_table_is_rejected(self) -> None:
        with self.assertRaisesRegex(DatabaseSchemaOutdatedError, "not initialized"):
            await verify_database_schema_for_connection(FakeConnection([(0,)]))

    async def test_outdated_schema_is_rejected(self) -> None:
        with self.assertRaisesRegex(DatabaseSchemaOutdatedError, "Required migration: 004"):
            await verify_database_schema_for_connection(FakeConnection([(1,), (0,)]))

    async def test_current_schema_is_accepted(self) -> None:
        connection = FakeConnection([(1,), (1,)])

        await verify_database_schema_for_connection(connection)

        self.assertEqual(len(connection._cursor.executed), 2)
        self.assertEqual(connection._cursor.executed[1][1], {"migration_id": "004"})


if __name__ == "__main__":
    unittest.main()
