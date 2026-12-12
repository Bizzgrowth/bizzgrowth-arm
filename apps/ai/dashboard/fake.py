"""Chat del dashboard simulado (AI_FAKE_MODE=true): SQL y respuestas deterministas."""

from __future__ import annotations

import unicodedata
from typing import Any

from dashboard.service import SqlResult

NO_QUERY = (
    "Puedo responder preguntas sobre propiedades, leads, citas, escalaciones y conversaciones "
    "de tu inmobiliaria."
)

# (palabras clave, SQL, explicación). El primero que coincide gana.
CANNED: list[tuple[tuple[str, ...], str, str]] = [
    (
        ("cita", "visita", "agenda"),
        "SELECT status AS estado, count(*)::int AS total FROM appointments "
        "WHERE scheduled_at >= now() AND status <> 'cancelled' GROUP BY status ORDER BY total DESC",
        "Citas próximas por estado.",
    ),
    (
        ("escalacion", "ticket", "caso"),
        "SELECT status AS estado, count(*)::int AS total FROM escalations "
        "GROUP BY status ORDER BY total DESC",
        "Escalaciones por estado.",
    ),
    (
        ("mensaje", "escribieron", "conversacion"),
        "SELECT role AS rol, count(*)::int AS total FROM messages "
        "WHERE created_at >= now() - interval '1 day' GROUP BY role ORDER BY role",
        "Mensajes de las últimas 24 horas por rol.",
    ),
    (
        ("lead", "cliente", "prospecto"),
        "SELECT status AS estado, count(*)::int AS total FROM leads "
        "GROUP BY status ORDER BY total DESC",
        "Leads por estado.",
    ),
    (
        ("propiedad", "inmueble", "casa", "apartamento"),
        "SELECT status AS estado, count(*)::int AS total FROM properties "
        "GROUP BY status ORDER BY total DESC",
        "Propiedades por estado.",
    ),
]


def _normalize(text: str) -> str:
    folded = unicodedata.normalize("NFD", text.lower())
    return "".join(c for c in folded if unicodedata.category(c) != "Mn")


class FakeDashboard:
    async def generate_sql(
        self, question: str, schema: str, timezone: str, now: str, tenant_name: str = ""
    ) -> SqlResult:
        q = _normalize(question)
        for words, sql, explanation in CANNED:
            if any(w in q for w in words):
                return SqlResult(sql, explanation)
        return SqlResult(None, NO_QUERY)

    async def answer(
        self,
        question: str,
        sql: str,
        columns: list[str],
        rows: list[dict[str, Any]],
        row_count: int,
        timezone: str,
    ) -> str:
        if row_count == 0 or not rows:
            return "No encontré resultados para tu pregunta."
        if row_count == 1 and len(columns) == 1:
            return f"El resultado es {rows[0].get(columns[0])}."
        first = ", ".join(f"{k}: {v}" for k, v in rows[0].items())
        return f"Encontré {row_count} resultados. El primero: {first}."
