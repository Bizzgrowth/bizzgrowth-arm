"""Validación de la intención del copiloto (motivos y reintento).

El modelo devuelve UNA intención JSON; aquí se valida (intención conocida, acciones permitidas,
referencias que existen, campos editables). cuando no sirve se devuelve también el MOTIVO
(un código fijo, sin texto del usuario ni datos personales) para el monitor y para pedirle al
modelo un reintento con esa retroalimentación (`retry_feedback`).

Caso observado: «unicamente en ese cambiala a 3 habitaciones y luego dame el
enlace para validar» salió inválido una vez y válido al repetirlo. Lo más probable con un pedido
en dos pasos («… y luego …»): el modelo devolvía DOS intenciones (una lista o dos objetos
seguidos) y el JSON no se podía leer. Ahora `parse_model_json` junta varias intenciones en una
(las operaciones de todas) y el prompt pide un solo objeto.
"""

from __future__ import annotations

import json
import re
from typing import Any

from app.copilot_schemas import CopilotOpOut, CopilotRunIn, CopilotRunOut, InvalidReason

INTENTS = {
    "answer",
    "show_property",
    "show_photos",
    "improve_message",
    "actions",
    "platform_only",
    "query",
}
# Parámetros que son referencias y el prefijo que deben tener.
REF_PARAMS = {
    "property": "P",
    "lead": "L",
    "escalation": "E",
    "user": "U",
    "advisor": "U",
    "owner": "O",
    "appointment": "A",
}
# Acciones cuyo `changes`/`fields` son campos de la publicación (las demás traen sus claves).
PROPERTY_FIELD_ACTIONS = {"edit_property", "create_property"}
MAX_TEXT = 3000
_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def _objects(raw: str) -> list[dict[str, Any]]:
    """Todos los objetos JSON del texto: uno, una lista de objetos o varios seguidos."""
    decoder = json.JSONDecoder(strict=False)
    found: list[dict[str, Any]] = []
    i = 0
    while i < len(raw):
        start = min((p for p in (raw.find("{", i), raw.find("[", i)) if p >= 0), default=-1)
        if start < 0:
            break
        try:
            value, end = decoder.raw_decode(raw, start)
        except ValueError:
            i = start + 1
            continue
        items = value if isinstance(value, list) else [value]
        found.extend(x for x in items if isinstance(x, dict))
        i = end
    return found


def _merge(objs: list[dict[str, Any]]) -> dict[str, Any]:
    """Varias intenciones en una: las operaciones de todas; si no hay, la primera."""
    if len(objs) == 1:
        return objs[0]
    with_ops = [o for o in objs if o.get("intent") in ("actions", "query") and o.get("ops")]
    if not with_ops:
        return objs[0]
    ops = [op for o in with_ops for op in (o.get("ops") or []) if isinstance(op, dict)]
    texts = [str(o["text"]) for o in objs if isinstance(o.get("text"), str) and o["text"].strip()]
    merged = {**with_ops[0], "intent": "actions", "ops": ops}
    if texts:
        merged["text"] = "\n".join(texts)
    return merged


def parse_model_json(text: str) -> dict[str, Any] | None:
    raw = _FENCE.sub("", (text or "").strip())
    objs = _objects(raw)
    return _merge(objs) if objs else None


def _refs(rows: list[dict[str, Any]]) -> set[str]:
    return {str(r.get("ref")) for r in rows if isinstance(r, dict) and r.get("ref")}


def _known_refs(p: CopilotRunIn) -> dict[str, set[str]]:
    return {
        "P": _refs(p.properties) | {"NEW"},
        "L": _refs(p.leads),
        "E": _refs(p.escalations),
        "U": _refs(p.team),
        "O": _refs(p.owners),
        "A": _refs(p.appointments),
    }


def clip_text(v: Any) -> str | None:
    s = str(v).strip() if isinstance(v, str | int | float) else ""
    return s[:MAX_TEXT] or None


class Invalid:
    """Motivo de la invalidez: `code` va al monitor; `hint` solo vuelve al modelo (reintento)."""

    def __init__(self, code: InvalidReason, hint: str = "") -> None:
        self.code: InvalidReason = code
        self.hint = hint


# (P7): nombres que el modelo usa como intención en vez de los de INTENTS.
INTENT_ALIASES = {
    "consulta": "query",
    "consultar": "query",
    "queries": "query",
    "action": "actions",
    "acciones": "actions",
    "accion": "actions",
    "change": "actions",
    "changes": "actions",
    "cambio": "actions",
    "cambios": "actions",
    "respuesta": "answer",
    "responder": "answer",
    "reply": "answer",
}
_NOT_PARAMS = {"intent", "text", "ops", "params"}


def normalize_intent(data: dict[str, Any], p: CopilotRunIn) -> dict[str, Any]:
    """flash-lite devolvía `{"intent": "list_appointments", …}` (el nombre
    de la consulta como intención) y el reintento repetía lo mismo → «No entendí bien el pedido».
    Si la intención es una consulta o acción PERMITIDA a esta persona, se convierte en una
    operación (sus parámetros: `params` o los demás campos del objeto). Su `text` se descarta: el
    resultado de una consulta lo arma SIEMPRE el servidor (nunca un dato que inventó el modelo).
    Una acción no permitida sigue siendo inválida (no se amplía nada)."""
    intent = data.get("intent")
    if not isinstance(intent, str) or intent in INTENTS:
        return data
    key = intent.strip()
    alias = INTENT_ALIASES.get(key.lower())
    if alias:
        return {**data, "intent": alias}
    if key not in {c.name for c in p.capabilities}:
        return data
    ops = data.get("ops")
    if not (isinstance(ops, list) and ops):
        raw = data.get("params")
        params = (
            raw
            if isinstance(raw, dict)
            else {k: v for k, v in data.items() if k not in _NOT_PARAMS}
        )
        ops = [{"action": key, "params": params}]
    return {"intent": "query", "ops": ops}


def check_intent(
    data: dict[str, Any] | None, p: CopilotRunIn
) -> tuple[CopilotRunOut | None, Invalid | None]:
    """Intención del modelo → (salida validada, None) o (None, motivo)."""
    if not data:
        return None, Invalid("bad_json")
    data = normalize_intent(data, p)
    intent = data.get("intent")
    if intent not in INTENTS:
        return None, Invalid("unknown_intent", f"la intención «{str(intent)[:40]}» no existe")
    known = _known_refs(p)
    allowed = {c.name for c in p.capabilities}
    queries = {c.name for c in p.capabilities if c.mode == "query"}
    fields = {f.key for f in p.editable_fields}
    out = CopilotRunOut(intent=intent, text=clip_text(data.get("text")))
    for key in ("property", "lead"):
        ref = clip_text(data.get(key))
        if ref and ref in known[REF_PARAMS[key]]:
            setattr(out, key, ref)
    if intent in ("show_property", "show_photos") and not out.property:
        return None, Invalid(
            "unknown_ref", "falta la referencia del apartamento (P1…) o no existe en los datos"
        )
    if intent == "show_photos":
        # Solo enteros positivos razonables (la API además los acota al total de fotos).
        raw = data.get("photos")
        nums = raw if isinstance(raw, list) else []
        out.photos = sorted({n for n in nums if isinstance(n, int) and 0 < n <= 500})[:10]
    if intent in ("actions", "query"):
        rejected: list[str] = []
        first: Invalid | None = None
        for raw in data.get("ops") or []:
            op, why = _validate_op(raw, allowed, known, fields, rejected)
            if op:
                out.ops.append(op)
            else:
                out.skipped_ops += 1
                first = first or why
        out.rejected_fields = sorted(set(rejected))[:20]
        # con algún cambio es una propuesta (las consultas se responden aparte); solo
        # consultas = query (sin SÍ).
        if out.ops:
            out.intent = "query" if all(o.action in queries for o in out.ops) else "actions"
        if not out.ops:
            if out.rejected_fields:
                return CopilotRunOut(
                    intent="platform_only", text=out.text, rejected_fields=out.rejected_fields
                ), None
            return None, first or Invalid("no_ops", "la lista ops está vacía")
    if intent in ("answer", "improve_message", "platform_only") and not out.text:
        return None, Invalid("missing_text", "falta el campo text")
    return out, None


def validate_intent(data: dict[str, Any] | None, p: CopilotRunIn) -> CopilotRunOut | None:
    """Intención del modelo → salida validada (None si no sirve)."""
    return check_intent(data, p)[0]


def _validate_op(
    raw: Any,
    allowed: set[str],
    known: dict[str, set[str]],
    fields: set[str],
    rejected: list[str],
) -> tuple[CopilotOpOut | None, Invalid | None]:
    if not isinstance(raw, dict):
        return None, Invalid("bad_op", "cada operación debe ser un objeto {action, params}")
    action = raw.get("action")
    params = raw.get("params") if isinstance(raw.get("params"), dict) else {}
    if not isinstance(action, str) or action not in allowed:
        return None, Invalid(
            "action_not_allowed",
            f"la acción «{str(action)[:40]}» no está en «Acciones permitidas»",
        )
    clean: dict[str, Any] = {}
    for key, value in params.items():
        if not isinstance(key, str) or key == "id" or key.endswith("_id"):
            continue  # los ids solo los pone el servidor (opción elegida por número)
        prefix = REF_PARAMS.get(key)
        if prefix:
            if value is None or value == "":
                continue  # referencia opcional que no aplica
            if not (isinstance(value, str) and value in known[prefix]):
                return None, Invalid(
                    "unknown_ref",
                    f"la referencia «{str(value)[:20]}» de «{key}» no existe en los datos",
                )
            clean[key] = value
        elif (
            key in ("changes", "fields")
            and action in PROPERTY_FIELD_ACTIONS
            and isinstance(value, dict)
        ):
            kept = {k: v for k, v in value.items() if k in fields}
            rejected.extend(k for k in value if k not in fields)
            clean[key] = kept
        else:
            clean[key] = value
    if action in ("edit_property", "create_property"):
        key = "changes" if action == "edit_property" else "fields"
        if not clean.get(key):
            if rejected:
                return None, Invalid("field_not_editable", "ese campo no es editable")
            return None, Invalid("missing_changes", f"«{action}» sin «{key}»")
    return CopilotOpOut(action=action, params=normalize_period(clean)), None


# periodos con nombre que entiende la API (el cálculo lo hace SIEMPRE el servidor).
PERIODS = {
    "today",
    "yesterday",
    "tomorrow",
    "this_week",
    "last_week",
    "next_week",
    "this_month",
    "last_month",
    "last_7_days",
    "last_30_days",
}
PERIOD_ALIASES = {
    "hoy": "today",
    "ayer": "yesterday",
    "manana": "tomorrow",
    "mañana": "tomorrow",
    "esta semana": "this_week",
    "semana": "this_week",
    "week": "this_week",
    "semana pasada": "last_week",
    "la semana pasada": "last_week",
    "previous_week": "last_week",
    "proxima semana": "next_week",
    "próxima semana": "next_week",
    "este mes": "this_month",
    "month": "this_month",
    "mes pasado": "last_month",
    "el mes pasado": "last_month",
    "previous_month": "last_month",
    "last_7d": "last_7_days",
    "last_30d": "last_30_days",
}


def normalize_period(params: dict[str, Any]) -> dict[str, Any]:
    """`period` con su clave (today, this_week…). Un alias conocido («hoy», «week») se
    traduce; uno que no se entiende se quita: así la API aplica el periodo que nombra el texto de
    la persona (red de seguridad) en vez de rechazar la consulta."""
    raw = params.get("period")
    if raw is None or raw == "":
        return params
    key = str(raw).strip().lower()
    if key in PERIODS:
        return {**params, "period": key}
    alias = PERIOD_ALIASES.get(key)
    if alias:
        return {**params, "period": alias}
    return {k: v for k, v in params.items() if k != "period"}


RETRY_INTRO = "Tu respuesta anterior no fue válida porque "
RETRY_RULES = (
    ". Responde de nuevo SOLO con UN objeto JSON (nunca una lista, ni varios objetos, ni texto "
    "alrededor), con las referencias que aparecen en los datos (P1, L1…; nunca el código ni el "
    "título) y solo acciones de «Acciones permitidas». Si una parte del pedido no la puedes hacer, "
    "haz la que sí (p. ej. el cambio) y deja la otra por fuera."
)
REASON_TEXT: dict[str, str] = {
    "bad_json": "no era un objeto JSON que se pudiera leer",
    "unknown_intent": "la intención no existe",
    "unknown_ref": "usaste una referencia que no existe en los datos",
    "action_not_allowed": "usaste una acción que no está en «Acciones permitidas»",
    "missing_text": "faltó el texto de la respuesta",
    "missing_changes": "la operación no traía los campos a cambiar",
    "field_not_editable": "pediste un campo que no está en «Campos editables»",
    "no_ops": "la lista de operaciones estaba vacía",
    "bad_op": "una operación no era un objeto {action, params}",
}


def retry_feedback(why: Invalid) -> str:
    """Retroalimentación del reintento. Auditoría 2: SOLO el texto fijo del código del motivo;
    nunca contenido del modelo (`hint` trae acciones o referencias que escribió él: reenviarlas
    como texto del sistema abría una vía de inyección)."""
    detail = REASON_TEXT.get(why.code, why.code)
    return f"{RETRY_INTRO}{detail}{RETRY_RULES}"
