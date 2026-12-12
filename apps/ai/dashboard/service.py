"""Chat del dashboard con Gemini: pregunta → SQL (solo lectura) y filas → respuesta breve.

El servicio no ejecuta SQL ni toca la base: la API valida la consulta (lista blanca, una sola
sentencia SELECT) y la ejecuta con un rol de solo lectura y RLS por tenant.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from google.genai import types

from agent.engine.loop import LLM, _text_of
from dashboard.prompts import ANSWER_SYSTEM, ANSWER_USER, SQL_SYSTEM
from multimodal.utility import strip_fences

MAX_SQL_CHARS = 5000
MAX_ROWS_IN_PROMPT = 50


@dataclass(frozen=True)
class SqlResult:
    sql: str | None
    explanation: str


def clean_sql(raw: str | None) -> str | None:
    """Normaliza la consulta del modelo: sin cercas de código ni `;` final; None si no aplica."""
    if not raw:
        return None
    sql = strip_fences(str(raw)).strip()
    if sql.lower().startswith("sql\n"):
        sql = sql[4:].strip()
    sql = re.sub(r";+\s*$", "", sql).strip()
    if not sql or sql.upper() in {"NULL", "NO_QUERY", "NONE"}:
        return None
    if not re.match(r"^(select|with)\b", sql, re.IGNORECASE):
        return None
    return sql[:MAX_SQL_CHARS]


def parse_sql_response(raw: str) -> SqlResult:
    """Interpreta la salida del modelo: JSON `{sql, explanation}`; tolera un bloque ```sql```."""
    text = strip_fences(raw)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        data = None
    if isinstance(data, dict):
        sql_value = data.get("sql")
        explanation = str(data.get("explanation") or "").strip()
        return SqlResult(clean_sql(sql_value if isinstance(sql_value, str) else None), explanation)
    if "NO_QUERY" in raw:
        return SqlResult(None, "")
    block = re.search(r"```(?:sql)?\s*([\s\S]*?)```", raw)
    candidate = block.group(1) if block else raw
    match = re.search(r"\b(SELECT|WITH)\b[\s\S]*", candidate, re.IGNORECASE)
    return SqlResult(clean_sql(match.group(0) if match else None), "")


def rows_for_prompt(rows: list[dict[str, Any]]) -> str:
    return json.dumps(rows[:MAX_ROWS_IN_PROMPT], ensure_ascii=False, default=str)[:12_000]


class DashboardService:
    """Chat de datos del panel con CUALQUIER proveedor: la cadena del panel (DeepSeek, OpenAI,
    Anthropic, Gemini, con respaldo) o, sin ella, Gemini por variables de entorno."""

    def __init__(self, llm: LLM, model: str) -> None:
        self._llm = llm
        self._model = model

    async def _generate(self, system: str, user: str, **config: Any) -> str:
        resp = await self._llm.generate(
            model=self._model,
            contents=[types.Content(role="user", parts=[types.Part(text=user)])],
            config=types.GenerateContentConfig(system_instruction=system, **config),
        )
        return _text_of(resp).strip()

    async def generate_sql(
        self, question: str, schema: str, timezone: str, now: str, tenant_name: str = ""
    ) -> SqlResult:
        system = SQL_SYSTEM.format(schema=schema, timezone=timezone, now=now)
        if tenant_name:
            system += f"\nNombre de la inmobiliaria: {tenant_name}"
        raw = await self._generate(
            system,
            question,
            temperature=0.1,
            max_output_tokens=2048,
            response_mime_type="application/json",
        )
        return parse_sql_response(raw)

    async def answer(
        self,
        question: str,
        sql: str,
        columns: list[str],
        rows: list[dict[str, Any]],
        row_count: int,
        timezone: str,
    ) -> str:
        user = ANSWER_USER.format(
            question=question,
            sql=sql,
            row_count=row_count,
            shown=min(len(rows), MAX_ROWS_IN_PROMPT),
            columns=", ".join(columns) or "(ninguna)",
            rows=rows_for_prompt(rows),
        )
        return await self._generate(
            ANSWER_SYSTEM.format(timezone=timezone), user, temperature=0.2, max_output_tokens=800
        )
