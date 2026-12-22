import unittest
from pathlib import Path
from unittest.mock import patch

from tests.support import prepare_backend_imports

prepare_backend_imports()

from app.repositories.llm_config import _api_key_for, ensure_llm_config_table, make_model_selector, parse_model_selector


class FakeCursor:
    def __init__(self, legacy_table_count: int) -> None:
        self.legacy_table_count = legacy_table_count
        self.executed: list[tuple[str, dict | None]] = []

    async def execute(self, sql: str, params: dict | None = None) -> None:
        self.executed.append((sql, params))

    async def fetchone(self):
        return (self.legacy_table_count,)


class FakeConnection:
    def __init__(self, legacy_table_count: int) -> None:
        self._cursor = FakeCursor(legacy_table_count)

    def cursor(self) -> FakeCursor:
        return self._cursor


class LlmModelConfigSelectorTests(unittest.TestCase):
    def test_selector_round_trip_uses_the_stable_configuration_id(self) -> None:
        self.assertEqual(make_model_selector(42), "llm-config:42")
        self.assertEqual(parse_model_selector("llm-config:42"), 42)

    def test_invalid_selector_is_not_treated_as_a_configuration(self) -> None:
        self.assertIsNone(parse_model_selector("deepseek-chat"))
        self.assertIsNone(parse_model_selector("llm-config:0"))
        self.assertIsNone(parse_model_selector("llm-config:not-a-number"))

    def test_legacy_migration_uses_normal_sql_string_literals(self) -> None:
        source = Path("app/repositories/llm_config.py").read_text(encoding="utf-8")
        self.assertIn("nvl(source.provider_name, 'OpenAI Compatible')", source)
        self.assertNotIn("nvl(source.provider_name, ''OpenAI Compatible'')", source)

    def test_custom_key_loaded_from_backend_dotenv_when_not_exported(self) -> None:
        with patch("app.repositories.llm_config.os.getenv", return_value=None), patch(
            "app.repositories.llm_config.dotenv_values", return_value={"TRUSTED_KNOWLEDGE_LLM_ALFRED_API_KEY": "secret"}
        ):
            self.assertEqual(_api_key_for({"api_key_env_var": "TRUSTED_KNOWLEDGE_LLM_ALFRED_API_KEY"}), "secret")


class LlmModelConfigSchemaTests(unittest.IsolatedAsyncioTestCase):
    async def test_fresh_schema_does_not_reference_missing_legacy_table(self) -> None:
        connection = FakeConnection(legacy_table_count=0)

        with patch("app.repositories.llm_config._table_ready", False):
            await ensure_llm_config_table(connection)

        executed_sql = "\n".join(sql.lower() for sql, _ in connection._cursor.executed)
        self.assertIn("from user_tables", executed_sql)
        self.assertNotIn("merge into ai_llm_model_configs", executed_sql)

    async def test_existing_legacy_table_is_imported_once(self) -> None:
        connection = FakeConnection(legacy_table_count=1)

        with patch("app.repositories.llm_config._table_ready", False):
            await ensure_llm_config_table(connection)

        merge_calls = [
            (sql, params)
            for sql, params in connection._cursor.executed
            if "merge into ai_llm_model_configs" in sql.lower()
        ]
        self.assertEqual(len(merge_calls), 1)
        self.assertEqual(merge_calls[0][1]["module_key"], "history_ask")


if __name__ == "__main__":
    unittest.main()
