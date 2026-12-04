import unittest

from tests.support import prepare_backend_imports

prepare_backend_imports()

from app.db.capabilities import MissingEmbeddingModelError, has_embedding_model, require_embedding_model


class FakeCursor:
    def __init__(self, count: int) -> None:
        self.count = count
        self.executed: list[tuple[str, dict]] = []

    async def execute(self, sql: str, params: dict) -> None:
        self.executed.append((sql, params))

    async def fetchone(self):
        return (self.count,)


class FakeConnection:
    def __init__(self, count: int) -> None:
        self._cursor = FakeCursor(count)

    def cursor(self) -> FakeCursor:
        return self._cursor


class DatabaseCapabilityTests(unittest.IsolatedAsyncioTestCase):
    async def test_has_embedding_model_returns_true(self) -> None:
        connection = FakeConnection(1)

        self.assertTrue(await has_embedding_model(connection))
        self.assertEqual(connection._cursor.executed[0][1], {"model_name": "BGE_BASE"})

    async def test_has_embedding_model_returns_false(self) -> None:
        self.assertFalse(await has_embedding_model(FakeConnection(0)))

    async def test_require_embedding_model_raises_clear_error(self) -> None:
        with self.assertRaisesRegex(MissingEmbeddingModelError, "BGE_BASE"):
            await require_embedding_model(FakeConnection(0))


if __name__ == "__main__":
    unittest.main()
