from __future__ import annotations

from typing import Any


EMBEDDING_MODEL_NAME = "BGE_BASE"
MISSING_EMBEDDING_MODEL_MESSAGE = "BGE_BASE 向量模型尚未配置，请先执行数据库模型导入脚本后再使用近似检索或向量刷新。"


class MissingEmbeddingModelError(RuntimeError):
    pass


async def has_embedding_model(connection: Any) -> bool:
    cursor = connection.cursor()
    await cursor.execute(
        """
        select count(*)
        from user_mining_models
        where model_name = :model_name
          and mining_function = 'EMBEDDING'
        """,
        {"model_name": EMBEDDING_MODEL_NAME},
    )
    row = await cursor.fetchone()
    return bool(row and int(row[0]) > 0)


async def require_embedding_model(connection: Any) -> None:
    if not await has_embedding_model(connection):
        raise MissingEmbeddingModelError(MISSING_EMBEDDING_MODEL_MESSAGE)
