"""Run from repo root: python3 -m unittest scripts.test_tk"""
import io
import json
import os
import tempfile
import unittest
from contextlib import ExitStack, redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from scripts import tk


class ImportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.file = self.root / "note.md"
        self.file.write_text("# Title\nBody", encoding="utf-8")
        self.records = {}
        self.calls = []
        self.user = "alice"
        self.output = io.StringIO()
        stack = ExitStack()
        self.addCleanup(stack.close)
        for mock in (patch.dict(os.environ, {"TK_CONFIG_DIR": tmp.name, "TK_API_KEY": "test",
                                            "TK_BASE_URL": "http://localhost:8022"}),
                     patch.object(tk, "build_opener"), redirect_stdout(self.output)):
            stack.enter_context(mock)
        tk.build_opener.return_value.open.side_effect = self.respond

    def respond(self, req, timeout):
        path = req.selector
        method = req.get_method()
        self.calls.append((method, path))
        data = json.loads(req.data) if req.data else None
        if path == "/api/auth/login":
            self.assertEqual(data, {"username": "alice", "password": "pw"})
            result = {"api_key": "test", "username": self.user}
        else:
            self.assertEqual(req.get_header("X-api-key"), "test")
            if path == "/api/auth/me":
                result = {"username": self.user}
            elif path == "/api/knowledge":
                self.assertEqual(method, "POST")
                key = len(self.records) + 1
                result = self.records[key] = dict(data, id=key)
            else:
                key = int(path.split("/")[-1])
                self.assertEqual(path, f"/api/knowledge/{key}")
                result = self.records[key]
                if method == "PATCH":
                    self.assertNotIn("blog_status", data)
                    result.update(data)
        return io.BytesIO(json.dumps(result).encode())

    def run_import(self, *flags):
        return tk.main(["import", str(self.file), *flags])

    def test_login_logout(self):
        os.environ.pop("TK_API_KEY")
        with patch.object(tk.getpass, "getpass", return_value="pw"):
            tk.main(["login", "alice"])
        if os.name != "nt":
            self.assertEqual(next(self.root.rglob("session.json")).stat().st_mode & 0o777, 0o600)
        tk.main(["whoami"])
        tk.main(["logout"])
        with self.assertRaises(ValueError):
            tk.main(["whoami"])
        self.run_import("--dry-run")
        self.assertEqual(len(self.calls), 2)

    def test_metadata_and_override(self):
        self.file.write_bytes(("---\r\ntitle: 标题\r\nsource: docs\r\ntags: [AI, DB]\r\n"
                               "---\r\n# 标题\r\n\r\n![图](a.png)").encode("utf-16"))
        self.run_import()
        self.assertEqual(self.records[1], dict(id=1, question="标题", answer="![图](a.png)",
                         source="docs", topic_tag="AI,DB", blog_status="未发布"))
        self.assertIn("图片", self.output.getvalue())
        self.run_import("--force", "--title", "New", "--source", "notes", "--tags", "AI")
        self.assertEqual(self.records[2]["question"], "New")
        self.assertEqual(self.records[2]["source"], "notes")
        self.assertEqual(self.records[2]["topic_tag"], "AI")

    def test_dry_run_skip_update_conflict(self):
        self.run_import("--dry-run")
        self.assertFalse(self.records)
        self.run_import()
        self.run_import()
        self.assertEqual(len(self.records), 1)
        self.file.write_text("changed")
        self.assertEqual(self.run_import(), 1)
        self.records[1]["blog_status"] = "已发布"
        self.run_import("--update", "--dry-run")
        self.assertEqual(self.records[1]["answer"], "Body")
        self.assertEqual(self.run_import("--update"), 0)
        self.assertEqual(self.records[1]["answer"], "changed")
        self.assertEqual(self.records[1]["blog_status"], "已发布")
        self.records[1]["answer"] = "remote"
        self.file.write_text("new")
        self.assertEqual(self.run_import("--update"), 1)
        self.assertEqual(self.records[1]["answer"], "remote")

    def test_scope(self):
        self.run_import()
        self.user = "bob"
        self.run_import()
        os.environ["TK_BASE_URL"] = "https://example.org"
        self.run_import()
        self.assertEqual(len(self.records), 3)

    def test_config(self):
        tk.main(["config", "https://example.org/"])
        tk.main(["config"])
        self.assertTrue(self.output.getvalue().endswith("http://localhost:8022\n"))
        os.environ.pop("TK_BASE_URL")
        with self.assertRaises(ValueError):
            tk.main(["config", "http://example.org"])
        tk.main(["config"])
        self.assertTrue(self.output.getvalue().endswith("https://example.org\n"))
        self.assertFalse(self.calls)

    def test_lock(self):
        path = self.root / "lock"
        with path.open("a+b") as first, path.open("a+b") as second:
            tk.lock_import(first)
            with self.assertRaises(OSError):
                tk.lock_import(second)
        with path.open("a+b") as third:
            tk.lock_import(third)

    def test_link_after_rename(self):
        self.run_import()
        self.file = self.file.rename(self.root / "other.md")
        self.assertEqual(self.run_import("--link-id", "1", "--title", "wrong"), 1)
        self.assertEqual(self.run_import("--link-id", "1"), 0)
        self.assertEqual(self.run_import(), 0)
        self.assertEqual(len(self.records), 1)

    def test_batch(self):
        sub = self.root / "sub"
        sub.mkdir()
        (sub / "a.txt").write_bytes("中文".encode("gb18030"))
        (sub / ".hidden.md").write_text("private")
        (sub / "b.md").write_text("# Empty")
        (sub / "big.md").write_bytes(b"x" * (tk.MAX_BYTES + 1))
        self.assertEqual(self.run_import(str(self.root), "-r"), 1)
        self.assertEqual(len(self.records), 2)
        self.assertEqual(self.records[2]["answer"], "中文")
        self.assertIn("失败=2", self.output.getvalue())

    def test_timeout_blocks_retry(self):
        opener = tk.build_opener.return_value.open
        opener.side_effect = lambda req, timeout: self.respond(req, timeout) if not req.data else self.timeout()
        self.assertEqual(self.run_import(), 1)
        opener.side_effect = self.respond
        self.assertEqual(self.run_import(), 1)
        self.assertFalse(self.records)
        self.assertEqual(self.run_import("--force"), 0)

    @staticmethod
    def timeout():
        raise TimeoutError()

    def test_rejection_allows_retry(self):
        def reject(req, timeout):
            if req.data:
                raise HTTPError(req.full_url, 422, "bad", {}, None)
            return self.respond(req, timeout)

        opener = tk.build_opener.return_value.open
        opener.side_effect = reject
        self.assertEqual(self.run_import(), 1)
        opener.side_effect = self.respond
        self.assertEqual(self.run_import(), 0)
