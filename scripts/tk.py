#!/usr/bin/env python3
"""trustedKnowledge 本地笔记导入工具。"""

import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from collections import Counter
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

EXTENSIONS = {".md", ".markdown", ".txt"}
MAX_BYTES = 2_000_000
DEFAULT_BASE = "http://localhost:8022"
FIELDS = ("question", "answer", "source", "topic_tag")


def scalar(value):
    value = value.strip()
    if len(value) >= 2 and value[0] in "'\"" and value[0] == value[-1]:
        return value[1:-1].strip()
    return value


def markdown(text, warnings):
    lines = text.split("\n")
    meta = {}
    if lines[0].strip() == "---":
        for i, line in enumerate(lines[1:102], 1):
            if line.rstrip() in ("---", "..."):
                for entry in lines[1:i]:
                    match = re.fullmatch(r"([a-zA-Z][\w-]*)\s*:\s*(.*)", entry)
                    if match:
                        meta[match[1].lower()] = scalar(match[2])
                lines = lines[i+1:]
                break
        else:
            warnings.append("Front Matter 未闭合，按正文处理")

    title = meta.get("title", "")
    fenced = False
    for i, line in enumerate(lines):
        if line.strip().startswith("```"):
            fenced = not fenced
        match = re.fullmatch(r"#\s+(\S.*)", line.strip())
        if not fenced and match:
            if not title or title == match[1]:
                title = match[1]
                del lines[i]
                if i < len(lines) and not lines[i].strip():
                    del lines[i]
            break

    raw = meta.get("tags", meta.get("tag", meta.get("topic_tag", "")))
    tags = ",".join(filter(None, map(scalar, re.split("[,，]", raw.strip("[]")))))[:100]
    if tags and not re.fullmatch("[a-zA-Z0-9_, ]+", tags):
        warnings.append("Front Matter 标签格式不符，已忽略")
        tags = ""
    body = "\n".join(lines).strip()
    if re.search(r"!\[[^]]*\]\((?!https?:|data:|/api/media/|#)", body, re.I):
        warnings.append("可能包含本地图片，仅导入文本")
    return title, body, meta.get("source", ""), tags


def parse_file(path, args):
    if path.suffix.lower() not in EXTENSIONS or not path.is_file():
        raise ValueError("需要 .md、.markdown 或 .txt 普通文件")
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("文件超过 2,000,000 字节")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("gb18030")
    body = text.replace("\0", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    warnings = []
    title = source = tags = ""
    if path.suffix.lower() != ".txt":
        title, body, source, tags = markdown(body, warnings)
    title = args.title or (title or path.stem.strip())[:4000]
    source = args.source or source[:200] or "local-file"
    tags = args.tags or tags
    if not body or not title or len(title) > 4000:
        raise ValueError("标题或正文为空，或标题超过 4000 字符")
    if len(source) > 200 or re.search(r"[\x00-\x1f\x7f]", source):
        raise ValueError("来源过长或含控制字符")
    if tags and not re.fullmatch(r"[\w ,，.#:/+-]{1,100}", tags):
        raise ValueError("标签格式错误或超过 100 字符")
    return dict(question=title, answer=body, source=source, topic_tag=tags or None), warnings


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def save(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        json.dump(data, tmp)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


def lock_import(stream):
    # Both locks are released on close, including after an interrupted import.
    if os.name == "nt":
        import msvcrt
        stream.seek(0)
        msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class API:
    def __init__(self, base):
        url = urlsplit(base)
        if (not url.hostname or url.username is not None or url.query or url.fragment
                or re.search(r"[\s\\]", base) or url.port == 0):
            raise ValueError("TK_BASE_URL 应为服务根地址")
        if url.scheme != "https" and not (
            url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
        ):
            raise ValueError("非本机服务必须使用 HTTPS")
        self.base = base.rstrip("/")
        self.token = None
        self.opener = build_opener(NoRedirect())

    def call(self, method, path, payload=None):
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["X-API-Key"] = self.token
        data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
        req = Request(self.base + "/api" + path, data, headers, method=method)
        try:
            with self.opener.open(req, timeout=30) as response:
                result = json.load(response)
        except HTTPError as exc:
            hint = {401: "请重新登录或检查 TK_API_KEY", 404: "记录或接口不存在，请核对",
                    409: "记录正被占用", 413: "请求过大", 422: "字段校验失败"}
            message = f"HTTP {exc.code} {hint.get(exc.code, exc.reason)}"
            if exc.code in hint or exc.code in (400, 403, 405):
                raise Rejected(message) from exc
            raise ValueError(message) from exc
        if not isinstance(result, dict):
            raise ValueError("API 返回格式错误")
        return result


class Rejected(ValueError):
    """The API explicitly rejected the operation before writing."""


def fingerprint(record):
    return digest({key: record[key] for key in FIELDS})


def import_one(path, args, api, index):
    payload, warnings = parse_file(path, args)
    for warning in warnings:
        print(f"[WARN] {path}: {warning}")
    label = f"{path} → {payload['question']} (来源={payload['source']}, 标签={payload['topic_tag'] or '-'})"
    if index is None:
        return "预览", label

    state = index / (digest(str(path)) + ".json")
    old = json.loads(state.read_text()) if state.exists() else {}
    local = fingerprint(payload)
    if args.link_id is not None:
        remote = api.call("GET", f"/knowledge/{args.link_id}")
        if remote["id"] != args.link_id or fingerprint(remote) != local:
            raise ValueError("指定记录与本地解析结果不一致，未关联")
        if not args.dry_run:
            save(state, {"id": args.link_id, "local": local, "remote": local})
        return "拟关联" if args.dry_run else "关联", f"{label} → ID={args.link_id}"
    endpoint = "/knowledge"
    method = "POST"
    action = "新增"
    if old and not args.force:
        if old.get("pending"):
            raise ValueError("上次提交结果未知，请核实；已有记录用 --link-id ID，确认需新增才用 --force")
        item_id = old["id"]
        label += f" (ID={item_id})"
        if old["local"] == local:
            return "跳过", label
        if not args.update:
            return "待更新", label + "，请使用 --update"
        endpoint += f"/{item_id}"
        remote = api.call("GET", endpoint)
        if remote["id"] != item_id or fingerprint(remote) != old["remote"]:
            raise ValueError(f"远端内容已修改，未覆盖 ID={item_id}")
        method = "PATCH"
        action = "更新"
    else:
        payload["blog_status"] = "未发布"

    if args.dry_run:
        return "拟" + action, label
    # Persist uncertainty before POST/PATCH: a timeout can follow a successful commit.
    save(state, {**old, "pending": True})
    try:
        record = api.call(method, endpoint, payload)
        if type(record["id"]) is not int or (method == "PATCH" and record["id"] != item_id):
            raise ValueError("返回 ID 异常")
        save(state, {"id": record["id"], "local": local, "remote": fingerprint(record)})
    except Rejected:
        save(state, old)
        raise
    except (OSError, ValueError, KeyError, HTTPException) as exc:
        raise ValueError(f"提交结果未知，请先核对页面：{exc}") from exc
    return action, f"{label} → ID={record['id']}"


def files(args):
    seen = set()
    for entry in args.paths:
        root = entry.expanduser()
        if root.is_dir():
            candidates = sorted(p for p in root.glob("**/*" if args.recursive else "*")
                                if not p.is_symlink() and p.suffix.lower() in EXTENSIONS
                                and not any(part.startswith(".") for part in p.relative_to(root).parts))
        else:
            candidates = [root]
        for path in candidates:
            path = path.resolve()
            if path not in seen:
                seen.add(path)
                yield path


def batch(args, api, index):
    counts = Counter()
    for path in files(args):
        try:
            status, message = import_one(path, args, api, index)
        except (ValueError, OSError, HTTPException, KeyError, TypeError) as exc:
            status, message = "失败", f"{path}: {exc}"
        print(f"[{status}] {message}")
        counts[status] += 1
    if not counts:
        raise ValueError("没有找到可导入的文件")
    print("合计", sum(counts.values()), " ".join(f"{k}={v}" for k, v in counts.items()))
    return int(bool(counts["失败"] or counts["待更新"]))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("config", help="查看或保存服务根地址").add_argument("url", nargs="?")
    sub.add_parser("login").add_argument("username", nargs="?")
    sub.add_parser("whoami")
    sub.add_parser("logout")
    imp = sub.add_parser("import", help="导入文件或目录")
    imp.add_argument("paths", nargs="+", type=Path)
    imp.add_argument("-r", "--recursive", action="store_true")
    imp.add_argument("--dry-run", action="store_true", help="只预览，不写入")
    for field in ("title", "source", "tags"):
        imp.add_argument("--" + field, type=str.strip)
    mode = imp.add_mutually_exclusive_group()
    mode.add_argument("--update", action="store_true", help="更新已关联且远端未修改的记录")
    mode.add_argument("--force", action="store_true", help="强制新增，可能产生重复记录")
    mode.add_argument("--link-id", type=int, help="仅在内容一致时恢复与指定 ID 的本地关联")
    args = parser.parse_args(argv)
    root = Path(os.getenv("TK_CONFIG_DIR") or Path.home() / ".config" / "trustedknowledge")
    config = root / "config.json"
    if args.cmd == "config" and args.url:
        base = API(args.url).base
        save(config, {"base": base})
        print("已保存:", base)
        if os.getenv("TK_BASE_URL"):
            print("当前 TK_BASE_URL 优先于已保存地址")
        return 0
    base = os.getenv("TK_BASE_URL")
    if not base and config.exists():
        base = json.loads(config.read_text(encoding="utf-8"))["base"]
    api = API(base or DEFAULT_BASE)
    if args.cmd == "config":
        print(api.base)
        return 0
    home = root / digest(api.base)
    session = home / "session.json"
    if args.cmd == "logout":
        session.unlink(missing_ok=True)
        print("已清除本机登录缓存；环境变量请另行 unset TK_API_KEY")
        return 0
    if args.cmd == "login":
        if os.getenv("TK_API_KEY"):
            raise ValueError("请先 unset TK_API_KEY，避免覆盖登录身份")
        print("登录服务:", api.base)
        username = args.username or input("用户名: ").strip()
        result = api.call("POST", "/auth/login", dict(username=username, password=getpass.getpass("密码: ")))
        save(session, {"api_key": result["api_key"]})
        print("已登录:", result["username"])
        return 0

    if args.cmd == "import" and (args.title or args.link_id is not None):
        if len(args.paths) != 1 or args.paths[0].expanduser().is_dir():
            parser.error("--title 和 --link-id 仅限单个文件")
        if args.link_id is not None and args.link_id < 1:
            parser.error("--link-id 必须为正整数")
    api.token = os.getenv("TK_API_KEY")
    if not api.token and session.exists():
        api.token = json.loads(session.read_text())["api_key"]
    if not api.token:
        if args.cmd == "import" and args.dry_run and args.link_id is None:
            print("离线预览：不检查重复及远端冲突")
            return batch(args, api, None)
        raise ValueError("请先运行 tk login 或设置 TK_API_KEY")
    user = api.call("GET", "/auth/me")["username"]
    print(f"{api.base} 用户: {user}")
    if args.cmd == "whoami":
        return 0
    index = home / digest(user)
    if args.dry_run:
        return batch(args, api, index)
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (home / "import.lock").open("a+b") as lock:
        lock_import(lock)
        return batch(args, api, index)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, HTTPException, KeyError, TypeError, EOFError) as error:
        sys.exit(f"错误: {error}")
