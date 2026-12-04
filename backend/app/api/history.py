from datetime import date
from typing import Annotated, Literal

import oracledb
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.errors import oracle_http_exception
from app.core.security import require_admin_user, require_current_user
from app.db.capabilities import MissingEmbeddingModelError
from app.repositories.history import list_history, refresh_history_vectors
from app.repositories.users import AuthContext
from app.schemas.history import HistoryListResponse


router = APIRouter(prefix="/history", tags=["history"])


@router.get("", response_model=HistoryListResponse)
async def get_history(
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: Annotated[str | None, Query(min_length=1, max_length=400)] = None,
    semantic_query: Annotated[str | None, Query(min_length=1, max_length=400)] = None,
    history_type: Annotated[str | None, Query(alias="type", min_length=1, max_length=100)] = None,
    username: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    week: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    day: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    learn_level: Annotated[int | None, Query(ge=0, le=100)] = None,
    v_needs_update: Annotated[int | None, Query(ge=0, le=1)] = None,
    date_from: date | None = None,
    date_to: date | None = None,
    sort_by: Literal["history_date", "id", "type", "username", "learn_level"] = "history_date",
    sort_dir: Literal["asc", "desc"] = "desc",
    auth_context: AuthContext = Depends(require_current_user),
) -> HistoryListResponse:
    try:
        items, total, summary = await list_history(
            limit=limit,
            offset=offset,
            q=q,
            semantic_query=semantic_query,
            history_type=history_type,
            username=username,
            week=week,
            day=day,
            learn_level=learn_level,
            v_needs_update=v_needs_update,
            date_from=date_from,
            date_to=date_to,
            sort_by=sort_by,
            sort_dir=sort_dir,
            auth_context=auth_context,
        )
    except MissingEmbeddingModelError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except oracledb.Error as exc:
        raise oracle_http_exception(exc, "Oracle rejected the history query") from exc

    return HistoryListResponse(items=items, total=total, limit=limit, offset=offset, summary=summary)


@router.post("/refresh-vectors", status_code=status.HTTP_204_NO_CONTENT)
async def post_refresh_history_vectors(_: AuthContext = Depends(require_admin_user)) -> None:
    try:
        await refresh_history_vectors()
    except MissingEmbeddingModelError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except oracledb.Error as exc:
        raise oracle_http_exception(exc, "Oracle rejected the History vectors refresh") from exc
