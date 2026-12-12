"""Chat del dashboard: pregunta → SQL de solo lectura, y filas → respuesta breve en español.

La API (apps/api) valida la consulta (lista blanca de tablas, una sola sentencia SELECT) y la
ejecuta con un rol de solo lectura y RLS por tenant; este servicio nunca toca la base.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.deps import get_dashboard, resolve_llm
from app.errors import ApiError, ai_not_configured, ok
from app.schemas import DashboardAnswerIn, DashboardSqlIn, LLMConfigIn
from dashboard.fake import FakeDashboard
from dashboard.service import DashboardService

router = APIRouter(prefix="/dashboard")

Dashboard = DashboardService | FakeDashboard
DashboardDep = Annotated[Dashboard | None, Depends(get_dashboard)]


def _require(service: Dashboard | None, llm: LLMConfigIn | None, settings: Settings) -> Dashboard:
    """La cadena del panel gana; sin ella, lo que haya por entorno (o el modo simulado)."""
    if llm is not None and not settings.ai_fake_mode:
        chain = resolve_llm(llm, None)
        if chain is not None:
            return DashboardService(chain, "")
    if service is None:
        raise ai_not_configured()
    return service


def _upstream(exc: Exception) -> ApiError:
    return ApiError(502, "AI_UPSTREAM_ERROR", f"Error del proveedor de IA: {type(exc).__name__}")


@router.post("/sql")
async def dashboard_sql(
    payload: DashboardSqlIn,
    service: DashboardDep,
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    svc = _require(service, payload.llm, settings)
    try:
        result = await svc.generate_sql(
            payload.question.strip(),
            payload.schema_text,
            payload.timezone,
            payload.now,
            payload.tenant_name.strip(),
        )
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"sql": result.sql, "explanation": result.explanation})


@router.post("/answer")
async def dashboard_answer(
    payload: DashboardAnswerIn,
    service: DashboardDep,
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    svc = _require(service, payload.llm, settings)
    try:
        answer = await svc.answer(
            payload.question.strip(),
            payload.sql,
            payload.columns,
            payload.rows,
            payload.row_count or len(payload.rows),
            payload.timezone,
        )
    except Exception as exc:
        raise _upstream(exc) from exc
    return ok({"answer": answer.strip()})
