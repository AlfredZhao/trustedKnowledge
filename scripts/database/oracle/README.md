# Trusted Knowledge Oracle 数据库初始化与升级

## 支持范围

- Oracle AI Database 26ai。
- `NLS_CHARACTERSET=AL32UTF8`。
- `MAX_STRING_SIZE=EXTENDED`。
- 初始化脚本只维护 Trusted Knowledge 自身对象，不维护旧系统的 `T_USERS`、`T_AI_CONTENT`、`F_LOGIN` 等对象。
- `BGE_BASE` ONNX 模型由实施人员准备；缺少模型时基础功能可用，近似检索和向量刷新保持禁用。

## 执行账号

迁移账号至少需要：

```text
CREATE SESSION
CREATE TABLE
CREATE VIEW
CREATE PROCEDURE
CREATE TRIGGER
CREATE JOB
```

导入 ONNX 模型时还需要 `CREATE MINING MODEL`，以及模型文件所在 Oracle Directory 的 `READ` 权限。

不要使用 `SYS` 或 `SYSTEM` 作为应用 Schema。

## 初始化或升级

使用 SQLcl 连接目标应用 Schema，在仓库根目录执行：

```bash
sql -name your_connection @scripts/database/oracle/install.sql
```

同一条命令同时用于：

- 空 Schema 初始化；
- 已有环境升级；
- 上次执行中断后的重试；
- 部署新应用版本前的结构收敛与验证。

脚本可以重复执行。已有表不会因为重复创建而报错，新迁移会补充缺失字段、索引和对象；View、Trigger、Package 和系统种子数据会收敛到仓库定义。

## BGE_BASE 模型

首次安装在没有 `BGE_BASE` 时会给出警告，并禁用 `TK_REFRESH_VECTORS_8H` 调度任务。

由 DBA 创建 Oracle Directory 并授权，例如：

```sql
create directory TK_MODEL_DIR as '/path/to/models';
grant read on directory TK_MODEL_DIR to YOUR_SCHEMA;
```

将兼容的 ONNX 模型文件放入该目录，修改：

```text
optional/import_bge_base.sql
```

顶部的 `model_directory` 和 `model_file`，然后执行：

```bash
sql -name your_connection @scripts/database/oracle/optional/import_bge_base.sql
```

导入完成后脚本会启用定时向量刷新任务。模型的输入名和输出名必须与脚本中的 metadata 匹配；不同来源的 ONNX 模型不能只改文件名后直接假定兼容。

## LLM 用量数据

新环境默认创建空表：

```text
TK_LLM_USAGE_SAMPLES
```

以及兼容应用查询的：

```text
V_LLM_USAGE
```

没有采集器时 AI 用量页面显示空状态，不依赖数据库服务器本地文件或 Oracle External Table。

## 后续结构变更规则

1. 已发布的 `V001...Vnnn` 文件不可修改。
2. 每次表结构变化新增一个版本文件，并在 `install.sql` 中按顺序引用。
3. View、Package、Trigger、Scheduler 和可重复种子数据放入 `repeatable/`。
4. 新字段必须同时更新 `verify.sql` 和数据库回归测试。
5. 不允许在 Repository 中新增未同步到本目录的运行时 DDL。
6. 删除字段、收紧长度、修改非空约束等可能丢失数据的变更，必须单独提供升级前检查和人工回滚说明。

## 验证

单独执行最终检查：

```bash
sql -name your_connection @scripts/database/oracle/verify.sql
```

正式发布前必须在空测试 Schema 中至少连续执行两次 `install.sql`，并验证第二次无错误、无重复系统数据、所有应用对象均为 `VALID`。
