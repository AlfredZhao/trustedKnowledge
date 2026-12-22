# 从命令行导入本地知识

tk 读取运行它的那台机器上的文件，通过现有 API 提交文本。个人电脑优先使用独立版，服务器上的笔记可以用后端容器内置版。不需要同时安装这两种版本。

## 独立版（使用时不需要安装 Python）

发布后，从「总览 → 版本号 → 系统信息 → 下载 tk 命令行工具」进入 GitHub Releases，选择对应的 tk-v 版本，下载可执行文件和同名 .sha256。首次发布前可自行构建。

| 平台 | 文件 |
|---|---|
| Linux x86_64 / ARM64 | tk-linux-amd64 / tk-linux-arm64 |
| macOS Intel / Apple Silicon | tk-darwin-amd64 / tk-darwin-arm64 |
| Windows x64 | tk-windows-amd64.exe |

Linux x86_64 示例（其他平台更换文件名；macOS 用 `shasum -a 256 -c` 校验）：

```bash
sha256sum -c tk-linux-amd64.sha256
mkdir -p "$HOME/.local/bin"
install -m 755 tk-linux-amd64 "$HOME/.local/bin/tk"
export PATH="$HOME/.local/bin:$PATH"
tk config https://knowledge.example.org
tk login
tk import ~/notes/example.md --dry-run
```

Windows PowerShell 示例（先核对哈希值与 .sha256 一致）：

```powershell
Get-FileHash .\tk-windows-amd64.exe -Algorithm SHA256
.\tk-windows-amd64.exe config https://knowledge.example.org
.\tk-windows-amd64.exe login
.\tk-windows-amd64.exe import "C:\Notes\示例.md" --dry-run
```

将示例地址替换为实际服务根地址，不含 /api。远程仅接受 HTTPS。单独运行 `tk config` 显示有效地址。优先级：TK_BASE_URL 环境变量 > tk config 保存的地址 > http://localhost:8022。**在宿主机访问本机 Compose 时使用 `tk config http://localhost:8021`**（或自定义映射端口），容器内则保持默认 8022。切换地址时不要误用另一个服务的 TK_API_KEY。

## 后端容器内置版

在 .env.docker 设置 `TK_IMPORT_DIR=/srv/notes`，替换为已存在的专用目录，确保容器内 app 用户（UID 10001）可以读取。不要暴露整个主目录。若未设置，/import 使用独立空卷。以下示例为源码部署，第一条命令会重建服务以应用镜像和卷配置：

```bash
docker compose --env-file .env.docker up -d --build
docker compose --env-file .env.docker exec backend tk config
docker compose --env-file .env.docker exec backend tk login
docker compose --env-file .env.docker exec backend tk import /import -r --dry-run
docker compose --env-file .env.docker exec backend tk import /import -r
docker compose --env-file .env.docker exec backend tk logout
```

预构建部署须先取得包含 tk 的新镜像。使用 `docker compose -f compose.deploy.yml --env-file .env.docker up -d`，后续 exec 同样加 `-f compose.deploy.yml`；Podman 可将 docker compose 替换为 podman-compose。旧镜像不会因修改 Compose 自动获得 tk。

配置、登录凭证和索引保存在 tk_config 卷（/app/tk-config）中。能执行容器命令的人共享容器内登录状态，建议导入后 logout。不要使用 down -v。更换宿主机挂载来源后，相同容器路径仍对应原索引；请先预览，不要直接批量 --update。

## Python 源码版

Python 3.10+，运行只用标准库。Windows 可将下方 tk 替换为 `py -3 scripts/tk.py`。

在项目根目录执行（别名仅当前终端有效，也可直接用 `scripts/tk.py`）：

```bash
alias tk="$PWD/scripts/tk.py"
# 默认 http://localhost:8022。远程部署请指定 HTTPS 根地址，不含 /api：
# export TK_BASE_URL=https://knowledge.example.org
tk login
tk whoami
tk import ~/notes/example.md --dry-run
tk import ~/notes/example.md
tk logout
```

## 登录与配置

登录时交互输入用户名和密码。登录凭证以明文保存在 `~/.config/trustedknowledge/<服务地址摘要>/session.json`（Unix 权限 0600，Windows 继承目录权限），不保存密码。通过 TK_CONFIG_DIR 可更换整个配置根目录。不要分享该目录。logout 只清除当前地址的本机登录缓存，不撤销服务端凭证，不删除导入索引。自动化任务可通过环境变量 `TK_API_KEY` 提供当前用户的有效凭证，优先于缓存；改为交互登录前先 `unset TK_API_KEY`。请先用 whoami 确认账号和地址。

## 文件和目录

```bash
tk import a.md b.markdown c.txt
tk import ~/notes/ -r --dry-run
tk import ~/notes/ -r
tk import a.md --title 'Oracle 实践' --tags Oracle,AI --source '个人笔记'
tk import a.md --update
tk import --help
```

- 每个文件一条知识，新增为未发布。目录默认只扫描第一层，-r 递归；目录扫描跳过隐藏路径和符号链接。请先预览，确认没有不应上传的文件。未提供凭证时 --dry-run 仅离线解析，有凭证时会验证身份，预览更新时可能读取详情，但不会写入。
- 单文件最多 2,000,000 字节。支持 UTF-8、带 BOM 的 UTF-16、GB18030。纯文本以文件名去后缀为标题。正文不能为空；本地图片不上传。
- Markdown 支持以下简单 Front Matter（不是完整 YAML）：

```markdown
---
title: Oracle 实践
source: 技术笔记
tags: [Oracle, AI]
---
# Oracle 实践

这里是正文。
```

标题依次取 --title、元数据 title、代码围栏外首个一级标题、文件名。与元数据同名或用作标题的一级标题从正文移除。来源默认 local-file。元数据标签可用 tags、tag 或 topic_tag，按页面规则仅接受英文、数字、下划线、空格和逗号，格式不符时警告并跳过。命令行参数优先，--title 仅限单文件。重复执行时请保留相同覆盖参数。

## 重复、更新与错误恢复

本地索引按服务地址、用户名和文件绝对路径隔离，记录 ID 和解析结果摘要，不保存正文。更换地址、设备、重命名文件或丢失索引后不会自动识别旧记录。不同路径下的同内容文件视为不同笔记。

- 已关联且解析结果不变时直接跳过，不检查远端是否仍存在。本地有变化时显示“待更新”，不会自动覆盖。
- --update 对未关联文件仍会新增；对已变更文件先 GET 比较标题、正文、来源和标签，再 PATCH 这四项，不修改发布状态。远端冲突或记录不存在时停止该文件的更新，请人工核对。检查与保存不是原子操作，避免同时从页面编辑。
- 请求超时或返回异常时可能已经写入。工具会阻止结果未知的文件再次自动提交。核实页面后，若已有内容相同的记录，用 `tk import a.md --link-id 123` 恢复关联，仅写本地索引。若确认需要另建记录，用 `tk import a.md --force`，这会强制新增并改为关联新 ID，不删除旧记录。
- 批量操作逐文件提交，失败不会回滚成功项。退出码 0 表示完成，非零表示有失败、待更新或命令错误。401 请重新登录或更换环境变量中的凭证。

测试：在仓库根目录运行 `python3 -m unittest scripts.test_tk -v`，使用模拟 HTTP 响应，不连接真实服务。

## 构建与发布（维护者）

在目标平台上用 Python 3.12 构建。以下为 Linux/macOS 命令，Windows 将 output/tk-venv/bin/python 换成 output\tk-venv\Scripts\python.exe：

```bash
python3 -m venv output/tk-venv
output/tk-venv/bin/python -m pip install pyinstaller==6.16.0
output/tk-venv/bin/python scripts/build_tk.py
```

脚本在 output/tk/ 输出当前平台的单文件程序和校验文件，自动用临时配置进行离线预览测试。Linux 需兼容的 glibc 和可执行临时目录。产物未做系统代码签名。

提交源码及 .github/workflows/tk.yml 后，可在 GitHub Actions 手动运行 tk CLI 工作流，仅生成五个平台的构建产物。确认可发布后推送独立标签（例如 `git tag tk-v1.0.0 && git push origin tk-v1.0.0`）才会在构建和校验通过后创建 GitHub Release，不替换主应用的 latest。需有对应架构的托管运行器和发布权限。
