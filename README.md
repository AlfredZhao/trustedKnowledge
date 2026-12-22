# Trusted Knowledge / 可信知识平台

基于 Oracle、FastAPI 和 React + Vite 的个人与小团队知识工作台。它把知识沉淀、AI 加工、内容发布、任务管理和工程协作串成可追溯的工作流。

## 核心流程

```text
信息录入 → 知识加工 → 可信工厂 → 发布
待办事项 → 当前记录 → 历史查询 → AI 问数
AI 编程 → 可信知识归档
```

无需打开页面即可导入本地笔记：`tk login` 后运行 `tk import ~/notes/example.md`。可用独立可执行文件、后端容器内置的 tk 或 Python 源码。详见[命令行导入指南](docs/cli-import.md)。

## 功能概览

- **知识与内容**：录入可信知识、Markdown 图片、知识/待办互转、AI 加工、博客稿件编辑与 MetaWeblog 发布。
- **记录与检索**：待办、当前记录、历史记录、英语素材，以及按业务域进行的受控 AI 问数。
- **AI 能力**：Skill 管理、知识加工、AI 编程任务与结果归档、LLM 用量监控。
- **协作与治理**：用户及可见范围管理、个人机密加密存储、AI 图谱和工作台总览。
- **使用体验**：桌面与移动端适配，生产构建支持 PWA 应用壳缓存。

## 技术栈

- 前端：React、TypeScript、Vite、Tailwind CSS
- 后端：FastAPI、Pydantic、python-oracledb
- 数据库：Oracle

## 目录

```text
frontend/    React 前端
backend/     FastAPI 服务与 Oracle 数据访问
scripts/     服务管理与发布辅助脚本
docs/        产品与回归说明
```

## 快速开始

1. 准备 Oracle 数据库，并创建后端配置：

   ```bash
   cd backend
   cp .env.example .env
   ```

   在 `.env` 中至少填写数据库连接、管理员密码和 API Key；如需使用个人机密功能，还应配置稳定的 `TRUSTED_KNOWLEDGE_PERSONAL_SECRET_KEY`。

   新环境或升级环境先使用应用 Schema 执行数据库安装器：

   ```bash
   sql -name your_connection @scripts/database/oracle/install.sql
   ```

   数据库要求 Oracle AI Database 26ai、`AL32UTF8` 和 `MAX_STRING_SIZE=EXTENDED`。安装器可重复执行；`BGE_BASE` 为可选的独立导入步骤，缺少时近似检索和向量刷新会禁用，详见 `scripts/database/oracle/README.md`。

2. 安装依赖：

   ```bash
   conda run -n alfred pip install -r backend/requirements.txt
   conda run -n alfred npm --prefix frontend install
   ```

3. 由开发者启动服务：

   ```bash
   ./scripts/start-all.sh
   ```

   默认访问地址为 `http://localhost:8021`，健康检查为 `http://localhost:8022/health`。

常用命令：

```bash
./scripts/status.sh
./scripts/stop-all.sh
cd frontend && npm run build
```

## Docker 部署

Docker Compose 会构建 React/Nginx 前端和 FastAPI 后端；Oracle 数据库仍作为外部服务使用。后端不暴露宿主机端口，浏览器请求统一由前端容器代理。

```bash
cp .env.docker.example .env.docker
# 编辑 .env.docker，填写 Oracle 地址和所有必需密钥
# 首次部署或升级镜像前，先对目标应用 Schema 执行：
sql -name your_connection @scripts/database/oracle/install.sql
docker compose --env-file .env.docker up -d --build
```

默认访问 `http://localhost:8021`。如果宿主机的 `8021` 已被占用，可在 `.env.docker` 中修改：

```env
TRUSTED_KNOWLEDGE_HOST_PORT=18021
```

重新执行 `docker compose --env-file .env.docker up -d` 后，访问 `http://localhost:18021`。容器内的 Nginx `80` 和后端 `8022` 端口保持不变。

常用 Docker 命令：

```bash
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker logs -f
docker compose --env-file .env.docker down
```

上传媒体、用户 Skill 和审计日志分别保存在 Docker 命名卷中。`docker compose down` 不会删除它们；不要使用 `docker compose down -v`，除非明确需要删除持久化数据。

容器中的 `localhost` 指向容器自身。如果 Oracle 位于其他服务器，应填写实际可访问的主机名或 IP；如果 Oracle 位于 Docker 宿主机，可将 DSN 主机写成 `host.docker.internal`，Compose 已为 Linux 配置 `host-gateway` 映射。

基础镜像默认关闭网页 Codex 和网页重启功能。Codex CLI、宿主机服务脚本及 Git 凭据不会被打包进容器。

新版后端镜像自带 `tk`。在 `.env.docker` 指定 `TK_IMPORT_DIR=/宿主机笔记目录` 后重建容器，该目录只读挂载到 `/import`；未设置时使用空命名卷。执行 `docker compose --env-file .env.docker exec backend tk --help` 检查。登录凭证和导入索引保存在独立的 `tk_config` 卷中。

### 预构建镜像部署（Docker / Podman）

`compose.deploy.yml` 只引用镜像、不读取源码构建，适合直接使用 GHCR 发布镜像或离线导入。默认镜像为：

```bash
ghcr.io/alfredzhao/trustedknowledge-backend:latest
ghcr.io/alfredzhao/trustedknowledge-frontend:latest
```

每次部署新版本镜像前，先从同版本源码包执行 `scripts/database/oracle/install.sql`。容器后端会校验迁移版本，数据库未初始化或版本落后时会拒绝启动，避免以新代码连接旧表结构。

生产部署建议将前后端固定为同一个版本标签，避免 `latest` 更新后发生非预期升级：

```env
TRUSTED_KNOWLEDGE_BACKEND_IMAGE=ghcr.io/alfredzhao/trustedknowledge-backend:v1.0.6
TRUSTED_KNOWLEDGE_FRONTEND_IMAGE=ghcr.io/alfredzhao/trustedknowledge-frontend:v1.0.6
```

发布镜像时必须向前后端传入同一组构建元数据，供 OCI 标签和总览“系统信息”使用；未传入时页面会明确显示开发模式或版本未知：

```bash
VERSION=v1.0.7
GIT_COMMIT=$(git rev-parse HEAD)
BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)

podman build -f backend/Dockerfile \
  --build-arg APP_VERSION="$VERSION" \
  --build-arg GIT_COMMIT="$GIT_COMMIT" \
  --build-arg BUILD_TIME="$BUILD_TIME" \
  -t "ghcr.io/alfredzhao/trustedknowledge-backend:$VERSION" \
  -t ghcr.io/alfredzhao/trustedknowledge-backend:latest .

podman build -f frontend/Dockerfile \
  --build-arg APP_VERSION="$VERSION" \
  --build-arg GIT_COMMIT="$GIT_COMMIT" \
  --build-arg BUILD_TIME="$BUILD_TIME" \
  -t "ghcr.io/alfredzhao/trustedknowledge-frontend:$VERSION" \
  -t ghcr.io/alfredzhao/trustedknowledge-frontend:latest .
```

从 GitHub 下载源码后执行 `docker compose up -d --build` 使用的是 `compose.yml`，生成的是本机 Compose 镜像，不会自动获得 GHCR 名称，也不会自动上传。只有显式使用 `ghcr.io/...` 标签并执行 `docker push` / `podman push` 才会发布到 GHCR。

离线部署时，优先使用 `podman save` / `podman load` 或 `docker save` / `docker load` 保留原 GHCR 标签；如果导入后的镜像使用了其它本地名称，可通过 `.env.docker` 中的两个镜像变量覆盖默认值。

使用 Podman 启动预构建镜像：

```bash
podman-compose -f compose.deploy.yml --env-file .env.docker up -d
podman-compose -f compose.deploy.yml --env-file .env.docker ps
```

Docker 环境使用等价的 `docker compose -f compose.deploy.yml ...` 命令。部署文件与源码构建版共用相同的端口、健康检查和持久化卷；切换部署方式时不要执行带 `-v` 的 `down`。

## 相关文档

- [前端功能说明](docs/frontend-overview.md)
- [Oracle 数据库初始化与升级](scripts/database/oracle/README.md)
- [变更日志](CHANGELOG.md)
- [回归注意事项](docs/regression-notes.md)

> 请勿提交 `backend/.env`。网页端 Codex、服务重启和第三方登录等可选能力默认受配置开关控制；仅应在可信环境中启用。
