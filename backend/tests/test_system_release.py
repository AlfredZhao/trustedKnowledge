import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from pydantic import ValidationError

from tests.support import prepare_backend_imports

prepare_backend_imports()

from app.api import system
from app.schemas.system import GithubReleaseRequest, GithubSyncResponse


class GithubReleaseTests(unittest.IsolatedAsyncioTestCase):
    async def test_system_info_reports_build_metadata_and_uptime(self) -> None:
        with (
            patch.object(system.settings, "app_version", "v1.0.7", create=True),
            patch.object(system.settings, "git_commit", "abcdef1234567890", create=True),
            patch.object(system.settings, "build_time", "2026-12-04T08:00:00Z", create=True),
            patch.object(system.settings, "deployment_mode", "container", create=True),
            patch.object(system, "_system_started_monotonic", 100.0),
            patch("app.api.system.time.monotonic", return_value=3723.8),
        ):
            result = await system.get_system_info()

        self.assertEqual(result.version, "v1.0.7")
        self.assertEqual(result.git_commit, "abcdef1234567890")
        self.assertEqual(result.build_time, "2026-12-04T08:00:00Z")
        self.assertEqual(result.deployment_mode, "container")
        self.assertEqual(result.uptime_seconds, 3623)
        self.assertTrue(result.started_at.endswith("+00:00"))

    async def test_system_capabilities_reports_missing_embedding_model(self) -> None:
        connection = object()

        class FakeAcquire:
            async def __aenter__(self):
                return connection

            async def __aexit__(self, exc_type, exc, tb):
                return None

        with (
            patch("app.api.system.acquire_connection", return_value=FakeAcquire()),
            patch("app.api.system.has_embedding_model", new=AsyncMock(return_value=False)),
        ):
            result = await system.get_system_capabilities()

        self.assertFalse(result.semantic_search_enabled)
        self.assertEqual(result.embedding_model_name, "BGE_BASE")
        self.assertIn("BGE_BASE", result.semantic_search_message or "")

    def test_release_request_rejects_non_semver_version(self) -> None:
        with self.assertRaises(ValidationError):
            GithubReleaseRequest(version="0.3", confirm="ok")

    async def test_release_requires_exact_ok_confirmation(self) -> None:
        with self.assertRaises(HTTPException) as captured:
            await system.release_code_to_github(GithubReleaseRequest(version="0.3.9", confirm="OK"))

        self.assertEqual(captured.exception.status_code, 400)

    async def test_release_invokes_fixed_version_arguments(self) -> None:
        expected = GithubSyncResponse(
            success=True,
            message="GitHub release completed.",
            exit_code=0,
            output_tail="done",
            log_path="logs/web-github-sync.log",
            completed_at="2026-08-13T00:00:00+00:00",
        )
        with patch("app.api.system._run_github_script", new=AsyncMock(return_value=expected)) as run_script:
            result = await system.release_code_to_github(GithubReleaseRequest(version="0.3.9", confirm="ok"))

        self.assertEqual(result, expected)
        run_script.assert_awaited_once_with(
            ["--version", "0.3.9"],
            "GitHub release completed.",
            "GitHub release failed.",
        )


if __name__ == "__main__":
    unittest.main()
