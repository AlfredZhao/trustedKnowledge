"""Build and smoke-test one native tk executable on the current host."""
import hashlib
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile


def main():
    system = platform.system().lower()
    arch = {"x86_64": "amd64", "amd64": "amd64", "arm64": "arm64",
            "aarch64": "arm64"}[platform.machine().lower()]
    name = f"tk-{system}-{arch}"
    root = Path(__file__).resolve().parents[1]
    dist = root / "output" / "tk"
    work = root / "output" / "tk-build" / name
    work.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, PYINSTALLER_CONFIG_DIR=str(work / "cache"))
    subprocess.run([
        sys.executable, "-m", "PyInstaller", "--onefile", "--noupx", "--noconfirm",
        "--name", name, "--distpath", dist, "--workpath", work,
        "--specpath", work, root / "scripts" / "tk.py",
    ], check=True, env=env)
    binary = dist / (name + (".exe" if os.name == "nt" else ""))
    with tempfile.TemporaryDirectory() as tmp:
        env.update(TK_CONFIG_DIR=tmp, TK_API_KEY="", TK_BASE_URL="", PYTHONUTF8="1")
        note = Path(tmp) / "例子.md"
        note.write_text("# SmokeTest\n正文", encoding="utf-8")
        subprocess.run([binary, "config", "http://localhost:8021"], check=True, env=env)
        output = subprocess.check_output([binary, "import", note, "--dry-run"], env=env)
        if b"SmokeTest" not in output:
            raise RuntimeError("Missing parsed title in preview")
    checksum = hashlib.sha256(binary.read_bytes()).hexdigest()
    Path(str(binary) + ".sha256").write_text(f"{checksum}  {binary.name}\n", encoding="ascii", newline="\n")
    print(binary)


if __name__ == "__main__":
    main()
