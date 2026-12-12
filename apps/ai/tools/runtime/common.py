"""Constantes y funciones puras de las tools del agente (limpieza, resúmenes, perfil)."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from tools.state import MAX_SHOWN_IDS

# Mismo nombre de logger que tenía `tools/runtime.py` (los registros no cambian de origen).
logger = logging.getLogger("tools.runtime")

VALID_OPERATION_TYPES = {"rent", "sale"}
VALID_PROPERTY_TYPES = {"apartment", "house", "land", "commercial", "office", "warehouse"}
# (SEC-28): el asistente NUNCA pone estados de cierre; solo los intermedios.
VALID_LEAD_STATUSES = {
    "new",
    "qualified",
    "contacted",
    "interested",
    "negotiating",
}
# Cierres que el asistente solo puede SUGERIR (el equipo los confirma o descarta en el panel).
CLOSING_STATUSES = {"won", "lost"}
# señales de interés que la IA marca con actualizar_lead (contracts LEAD_INTEREST_SIGNALS).
INTEREST_SIGNALS = {"financing", "visit_request"}
CLOSE_SUGGESTION_NOTE = (
    "Quedó una sugerencia de cierre para que el equipo la revise; el estado del cliente NO "
    "cambió. No le digas al cliente que su proceso quedó cerrado ni registrado como compra."
)
# el cliente quedó en «no contactar» (Ley 2300).
NO_CONTACT_NOTE = (
    "Listo: ya no le escribiremos por iniciativa nuestra (recordatorios, seguimientos, "
    "encuestas). Confírmaselo en una frase, sin insistir ni ofrecerle inmuebles; si vuelve a "
    "escribir, lo atiendes normal."
)
VALID_REASONS = {"user_request", "complex_question", "complaint", "negotiation", "timeout"}
VALID_PRIORITIES = {"normal", "high", "critical"}
ACTIVE_APPOINTMENT_STATUSES = {"scheduled", "confirmed", "pending_approval"}
# Tools de solo lectura: si el modelo las repite con los mismos argumentos, se devuelve la caché.
DEDUP_TOOLS = {
    "buscar_propiedades",
    "consultar_disponibilidad",
    "ver_propiedad",
    "info_inmobiliaria",
    "buscar_conocimiento",
}

PROPERTY_NOT_AVAILABLE = "PROPERTY_NOT_AVAILABLE"
UNAVAILABLE_MESSAGE = (
    "La propiedad ya no está disponible (vendida, arrendada o retirada). No la ofrezcas, no "
    "envíes sus fotos ni agendes visitas; dile al cliente que ya no está disponible y ofrece "
    "buscar opciones similares."
)

ESCALATION_NOTE = (
    "Escalación creada: el asistente queda EN PAUSA y un asesor humano continúa la "
    "conversación. Dile al cliente que un asesor le escribirá en breve (no le hagas más "
    "preguntas ni prometas seguir tú con el tema)."
)
ESCALATION_INFO_NOTE = (
    "Aviso al equipo registrado (escalación informativa): TÚ sigues atendiendo este chat. Dile al "
    "cliente, natural y en una frase, que ese dato se lo confirma el asesor (sin decir "
    "«escalé» ni «ticket»), y continúa ayudándolo con lo demás."
)
# una escalación por turno; la segunda llamada no crea nada.
ESCALATION_ONCE_NOTE = (
    "Ya escalaste en este turno: el asesor verá la conversación completa. No vuelvas a escalar; "
    "contéstale al cliente."
)
HISTORY_PAGE_SIZE = 10
HISTORY_ITEM_CHARS = 700
HISTORY_ROLES = {
    "cliente": "user",
    "user": "user",
    "usuario": "user",
    "asistente": "assistant",
    "assistant": "assistant",
    "bot": "assistant",
}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")

ISO8601 = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:\d{2}|Z)$")


def _num(p: dict[str, Any], key: str) -> float:
    try:
        return float(p.get(key) or 0)
    except (TypeError, ValueError):
        return 0.0


def clean_properties(result: dict[str, Any], max_props: int) -> dict[str, Any]:
    """Descarta propiedades sin precio o sin imágenes y recorta a `max_props`."""
    if not result.get("success"):
        return result
    data = result.setdefault("data", {})
    props = data.get("properties") or []
    original = len(props)
    # Precio oculto (`show_prices=false`: ambos nulos) sí se lista; un precio 0 no.
    props = [
        p
        for p in props
        if _num(p, "price") > 0
        or _num(p, "rent_price") > 0
        or (p.get("price") is None and p.get("rent_price") is None)
    ]
    props = [p for p in props if p.get("images")]
    eligible = len(props)  # el total refleja lo descartado, no el recorte a max_props
    props = props[:max_props]
    for p in props:
        p.pop("formatted_description", None)
    data["properties"] = props
    data["total"] = max(0, int(data.get("total") or 0) - (original - eligible))
    return result


LIST_AMENITIES_MAX = 8


def compact_property(p: dict[str, Any]) -> dict[str, Any]:
    """Versión corta que ve el modelo: sin URLs de media (solo conteos) para ahorrar tokens."""
    extra: dict[str, Any] = {}
    # «¿tiene balcón / parqueadero?» sobre el listado sin pedir la ficha de cada uno.
    amenities = [str(a)[:40] for a in (p.get("amenities") or []) if str(a).strip()]
    if amenities:
        extra["amenities"] = amenities[:LIST_AMENITIES_MAX]
    if p.get("parking_spots") not in (None, ""):
        extra["parking_spots"] = p["parking_spots"]
    base = {
        "id": p.get("id", ""),
        "title": p.get("title", ""),
        "price": p.get("price", 0),
        "currency": p.get("currency") or "COP",
        "rent_price": p.get("rent_price"),
        # Con ubicación aproximada la API ya no envía `address` (solo zona y ciudad).
        "address": p.get("address") or "",
        "location_precision": p.get("location_precision") or "approximate",
        "zone": p.get("zone", ""),
        "city": p.get("city", ""),
        "bedrooms": p.get("bedrooms"),
        "bathrooms": p.get("bathrooms"),
        "total_area": p.get("total_area"),
        "operation_type": p.get("operation_type", ""),
        "property_type": p.get("property_type", ""),
        "property_code": p.get("property_code", ""),
        "admin_fee": p.get("admin_fee"),
        "images_count": len(p.get("images") or []),
        "videos_count": len(p.get("videos") or []),
        # la API ya ordena destacados primero; el modelo los presenta en ese orden.
        "is_featured": bool(p.get("is_featured")),
    }
    return base | extra


# (chats reales 2026-12-07): «¿y si son 10 o 100? ¿los va a citar a todos?». Con más de
# SUMMARY_FROM resultados, la búsqueda trae además un RESUMEN (cuántos, habitaciones, desde–hasta)
# para abrir con él en vez de listarlos todos cuando el cliente aún no dijo qué busca.
SUMMARY_FROM = 4


def _span(values: list[float]) -> list[float] | None:
    return [min(values), max(values)] if values else None


def inventory_summary(props: list[dict[str, Any]], total: int) -> dict[str, Any] | None:
    """Resumen de lo encontrado (sobre lo que trajo la página; `parcial` si hay más)."""
    if total < SUMMARY_FROM:
        return None

    def nums(key: str) -> list[float]:
        out: list[float] = []
        for p in props:
            try:
                v = float(p.get(key) or 0)
            except (TypeError, ValueError):
                continue
            if v > 0:
                out.append(v)
        return out

    beds = sorted({int(b) for b in nums("bedrooms")})
    summary: dict[str, Any] = {"total": total}
    if beds:
        summary["habitaciones"] = beds
    for key, label in (("price", "precio"), ("rent_price", "arriendo"), ("total_area", "m2")):
        span = _span(nums(key))
        if span:
            summary[label] = span
    if total > len(props):
        summary["parcial"] = True
    return summary


def property_summary(p: dict[str, Any]) -> dict[str, Any]:
    summary = {
        "id": p.get("id", ""),
        "title": p.get("title", ""),
        "price": p.get("price", 0),
        "address": p.get("address") or "",
        "zone": p.get("zone", ""),
        "city": p.get("city", ""),
        "property_code": p.get("property_code", ""),
    }
    # para reconocer «el de 73 m²» o «el de 3 habitaciones» en la última lista.
    for key in ("rent_price", "total_area", "bedrooms"):
        if p.get(key) not in (None, "", 0):
            summary[key] = p[key]
    return summary


def slots_text(slots: list[dict[str, Any]]) -> str:
    return "\n".join(f"- {s.get('day')}: {s.get('start')} a {s.get('end')}" for s in slots)


def slots_message(slots: list[dict[str, Any]]) -> str:
    return (
        f"El propietario tiene horarios específicos para visitas:\n{slots_text(slots)}\n"
        "Por favor indica qué día y hora prefieres de los disponibles."
    )


# códigos de la API cuando el cupo pedido no sirve (create-appointment / reschedule).
SLOT_ERROR_CODES = {"SLOT_TAKEN", "SLOT_UNAVAILABLE"}
SLOT_REASON_TEXT = {
    "slot_taken": "ese horario se acaba de ocupar (otra persona lo tomó primero)",
    "outside_availability": "ese horario no está disponible para visitas",
    "too_soon": "ese horario es demasiado pronto para organizar la visita",
    "beyond_horizon": "ese horario está demasiado lejos; aún no se agenda con tanta anticipación",
    "closed_day": "ese día no hay visitas (domingo, festivo o día sin atención)",
}


def free_slot_label(slot: dict[str, Any]) -> str:
    """Etiqueta legible de un cupo (`label` de la API; si falta, la hora ISO)."""
    return str(slot.get("label") or slot.get("start") or "").strip()


def free_slots_text(slots: list[dict[str, Any]], limit: int = 9) -> str:
    return "\n".join(f"- {free_slot_label(s)}" for s in slots[:limit] if free_slot_label(s))


def free_slots_message(slots: list[dict[str, Any]]) -> str:
    """Cupos libres para el cliente (solo horas que devolvió la API)."""
    if not slots:
        return (
            "No hay cupos libres para visitar esta propiedad en los próximos días. No propongas "
            "horas: ofrece que un asesor lo contacte (crear_escalacion) o mirar otra propiedad."
        )
    # es una MUESTRA. Una hora que no está aquí no está «ocupada»: se verifica.
    return (
        f"Cupos libres para la visita (muestra):\n{free_slots_text(slots)}\n"
        "Ofrece estos horarios (máximo los que indica tu configuración) y pregunta cuál prefiere. "
        "Si el cliente pide OTRA hora, verifícala con consultar_disponibilidad(hora=...) antes "
        "de decir que no hay."
    )


def requested_slot_result(result: dict[str, Any]) -> dict[str, Any]:
    """Respuesta de `consultar_disponibilidad(hora=…)` para el modelo."""
    req = (result.get("data") or {}).get("requested") or {}
    start = str(req.get("start") or "")
    label = free_slot_label(req)
    if req.get("available"):
        result["message_for_client"] = f"Sí hay cupo el {label}."
        result["note"] = (
            f"Esa hora ESTÁ LIBRE. Si ya tienes los datos para agendar, llama YA "
            f"solicitar_cita(scheduled_at='{start}'); si no, pídelos (sin ofrecer otras horas)."
        )
        return result
    alternatives = req.get("alternatives") or []
    reason = str(req.get("message") or "Esa hora no está disponible")
    if alternatives:
        result["message_for_client"] = (
            f"{reason}. Horarios libres cercanos:\n{free_slots_text(alternatives)}"
        )
        result["note"] = (
            "Esa hora NO está libre: dilo en una frase y ofrece SOLO esas alternativas."
        )
    else:
        result["message_for_client"] = free_slots_message([])
    return result


_YES = {"si", "sí", "yes", "y", "s", "confirmo", "confirmado", "asisto", "voy", "true"}
_NO = {"no", "n", "false", "declino", "no asisto", "no voy", "no puedo"}


def normalize_answer(value: object) -> str | None:
    """Respuesta del modelo a `confirmar_asistencia` → 'yes' | 'no' (None si no es clara)."""
    text = " ".join(str(value or "").strip().lower().replace(".", "").split())
    if text in _YES:
        return "yes"
    if text in _NO:
        return "no"
    return None


SLOT_ERROR_NOTE = (
    "El cupo pedido NO quedó agendado. Discúlpate en UNA sola frase (sin hablar de errores) y "
    "ofrece SOLO las horas de `alternatives` (no inventes horas). Si no hay alternativas, "
    "ofrece otra fecha (vuelve a llamar consultar_disponibilidad con `desde`) o que un asesor "
    "lo contacte."
)


def is_slot_error(result: dict[str, Any]) -> bool:
    """¿Es un 409 de cupo (ocupado o fuera de disponibilidad) con o sin alternativas?"""
    return not result.get("success") and (
        result.get("error_code") in SLOT_ERROR_CODES or bool(result.get("alternatives"))
    )


def slot_error_message(result: dict[str, Any]) -> str:
    """Texto para el cliente de un 409 de cupo: disculpa breve + alternativas."""
    why = SLOT_REASON_TEXT.get(str(result.get("reason") or ""), "ese horario no está disponible")
    alternatives = result.get("alternatives")
    if isinstance(alternatives, list) and alternatives:
        return f"Qué pena, {why} 🙏 Tengo libre:\n{free_slots_text(alternatives)}\n¿Cuál te sirve?"
    return (
        f"Qué pena, {why} 🙏 Por ahora no veo otros horarios libres para esa visita. ¿Quieres "
        "que un asesor te contacte para coordinarla o miramos otra fecha?"
    )


_PHONE_CHARS = re.compile(r"[\s\-.()]")


def _clean_phone(value: str | None) -> str | None:
    """Teléfono que dio el cliente: solo dígitos y `+` (7–15 dígitos); si no, se ignora."""
    if not value:
        return None
    raw = _PHONE_CHARS.sub("", value.strip())
    if not re.fullmatch(r"\+?\d{7,15}", raw):
        return None
    return raw


def _short(obj: Any, limit: int = 160) -> str:
    text = json.dumps(obj, ensure_ascii=False, default=str)
    return text if len(text) <= limit else text[:limit] + "…"


def _profile_patch(values: dict[str, Any]) -> dict[str, Any]:
    """Argumentos de tools (búsqueda / actualizar_lead) → claves del perfil de memoria."""
    patch: dict[str, Any] = {}
    if values.get("operation_type") in VALID_OPERATION_TYPES:
        patch["operation_type"] = values["operation_type"]
    for key in ("budget_max", "budget_min", "bedrooms_min", "city", "name"):
        if values.get(key) not in (None, ""):
            patch[key] = values[key]
    if values.get("zone"):
        patch["zones"] = [values["zone"]]
    if values.get("property_type") in VALID_PROPERTY_TYPES:
        patch["property_types"] = [values["property_type"]]
    if values.get("objecion"):
        patch["objections"] = [values["objecion"]]
    if values.get("fecha"):
        patch["dates"] = [values["fecha"]]
    if values.get("dato_clave"):
        patch["other_facts"] = [values["dato_clave"]]
    return patch


def trim_ids(ids: list[str], limit: int = MAX_SHOWN_IDS) -> list[str]:
    seen: list[str] = []
    for i in ids:
        if i and i not in seen:
            seen.append(i)
    return seen[-limit:]
