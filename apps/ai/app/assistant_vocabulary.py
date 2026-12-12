"""Vocabulario de los nodos del asistente: los MISMOS valores que contracts (`src/assistant/`).

Contracts es la fuente de verdad (`node-schemas.ts`, `runtime.ts`); aquí se repiten con los mismos
nombres y en el mismo orden. Los nombres que usó antes este servicio se aceptan como ALIAS de
compatibilidad (se traducen al nombre de contracts). Un valor que no es de contracts ni alias NO se
pierde en silencio: se descarta con aviso en `warnings` de la respuesta y en el log.

La paridad la vigila `tests/test_assistant_contract.py` contra el JSON Schema que exporta contracts
(`tests/support/assistant-runtime.schema.json`, regenerar con
`npx tsx apps/ai/scripts/exportar-esquema-asistente.ts`): si contracts agrega un valor o un campo
con valores fijos y este archivo no lo conoce, la prueba falla.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

# --- version / herramientas (runtime.ts) ---------------------------------------------------------
RUNTIME_MODES = ("published", "draft", "version", "default")
ASSISTANT_TOOLS = (
    "buscar_propiedades",
    "enviar_media",
    "actualizar_lead",
    "consultar_historial",
    "crear_escalacion",
    "consultar_disponibilidad",
    "solicitar_cita",
    "reprogramar_cita",
    "cancelar_cita",
    "confirmar_asistencia",
    # («Empleado IA»): al final, en el mismo orden que contracts.
    "ver_propiedad",
    "info_inmobiliaria",
    "pausar_conversacion",
    # el turno no necesita respuesta (sin pausar ni escalar).
    "sin_respuesta",
    # spam de contenido (la API lo valida).
    "marcar_spam",
    # búsqueda híbrida en los documentos de Conocimiento.
    "buscar_conocimiento",
)
# Herramientas de contracts que este servicio aún no declara al modelo: se reconocen sin aviso.
# Vacío desde (`reprogramar_cita` y `confirmar_asistencia` ya están declaradas).
TOOLS_NOT_YET_DECLARED: frozenset[str] = frozenset()

# --- nodos (node-schemas.ts) ---------------------------------------------------------------------
AFTER_HOURS_MODES = ("answer_and_promise", "answer_and_escalate_now")
QUALIFICATION_FIELDS = (
    "operation",
    "location",
    "budget",
    "property_type",
    "bedrooms",
    "move_in_date",
    "payment_method",
    "pets",
    "parking",
)
QUALIFICATION_STRATEGIES = ("show_first", "qualify_first")
CARD_FIELDS = ("price", "admin_fee", "area", "rooms", "reference", "link")
# La «Ref.» es un código interno; sigue disponible en el panel, pero no por defecto.
DEFAULT_CARD_FIELDS = tuple(f for f in CARD_FIELDS if f != "reference")
NO_RESULTS_MODES = ("register_and_notify", "escalate")
# `full_name` es fijo: siempre se pide.
SCHEDULING_REQUIRED_DATA = ("full_name", "document_id", "visitors_count", "email")
DEFAULT_SCHEDULING_REQUIRED_DATA = ("full_name", "document_id")
LATE_CANCEL_NOTIFY = ("advisor", "advisor_and_admin")
ESCALATION_REASONS = (
    "asks_for_human",
    "complaint",
    "negotiation",
    "sell_or_consign",
    "unanswered_question",
    "upset_client",
    "financing",
)
# No se pueden desmarcar.
FIXED_ESCALATION_REASONS = ("asks_for_human", "complaint", "negotiation")
DEFAULT_ESCALATION_REASONS = tuple(r for r in ESCALATION_REASONS if r != "financing")
KNOWLEDGE_PRECISIONS = ("strict", "normal", "broad")
KNOWLEDGE_USE_WHEN = ("when_asked", "when_relevant")
MEMORY_DEPTHS = ("normal", "wide")
ADDRESS_AS = ("tu", "usted")
EMOJI_LEVELS = ("none", "few", "normal")
REGIONAL_STYLES = ("neutral", "colombian")
ANSWER_LENGTHS = ("short", "medium")

# --- alias de compatibilidad (nombre viejo → nombre de contracts) --------------------------------
QUALIFICATION_ALIASES: Mapping[str, str] = {
    "move_date": "move_in_date",
    "zone": "location",
    "city": "location",
    "city_zone": "location",
    "type": "property_type",
}
SCHEDULING_REQUIRED_ALIASES: Mapping[str, str] = {
    "name": "full_name",
    "id_number": "document_id",
    "cedula": "document_id",
    "document": "document_id",
    "visitors": "visitors_count",
}
ESCALATION_ALIASES: Mapping[str, str] = {
    "human_request": "asks_for_human",
    "user_request": "asks_for_human",
    "person": "asks_for_human",
    "sell": "sell_or_consign",
    "consign": "sell_or_consign",
    "unanswered": "unanswered_question",
    "upset": "upset_client",
}

# Ruta en el JSON Schema de contracts → valores que reconoce este servicio (`[]` = elemento de
# lista). Toda ruta con `enum` en el esquema debe estar aquí, con exactamente los mismos valores.
CONTRACT_ENUMS: Mapping[str, tuple[str, ...]] = {
    "version.mode": RUNTIME_MODES,
    "tools[]": ASSISTANT_TOOLS,
    "nodes.hours.after_hours_mode": AFTER_HOURS_MODES,
    "nodes.qualification.questions[].field": QUALIFICATION_FIELDS,
    "nodes.qualification.strategy": QUALIFICATION_STRATEGIES,
    "nodes.search.card_fields[]": CARD_FIELDS,
    "nodes.search.no_results": NO_RESULTS_MODES,
    "nodes.scheduling.required_data[]": SCHEDULING_REQUIRED_DATA,
    "nodes.reminders.late_cancel_notify": LATE_CANCEL_NOTIFY,
    "nodes.escalation.reasons[]": ESCALATION_REASONS,
    "nodes.knowledge.precision": KNOWLEDGE_PRECISIONS,
    "nodes.knowledge.use_when": KNOWLEDGE_USE_WHEN,
    "nodes.memory.depth": MEMORY_DEPTHS,
    "nodes.style.address_as": ADDRESS_AS,
    "nodes.style.emojis": EMOJI_LEVELS,
    "nodes.style.regional": REGIONAL_STYLES,
    "nodes.style.length": ANSWER_LENGTHS,
}
# Campos que solo usa la API (al recuperar o al notificar): este servicio los recibe y los
# conserva, pero no cambian el prompt.
HANDLED_BY_API = frozenset({"nodes.reminders.late_cancel_notify", "nodes.knowledge.precision"})


def canonical_list(
    values: Iterable[str],
    allowed: Iterable[str],
    label: str,
    warnings: list[str],
    aliases: Mapping[str, str] | None = None,
) -> list[str]:
    """Traduce alias, quita repetidos (conserva el orden) y descarta lo desconocido CON aviso."""
    known = tuple(allowed)
    out: list[str] = []
    unknown: list[str] = []
    for raw in values:
        value = (aliases or {}).get(raw, raw)
        if value not in known:
            if raw not in unknown:
                unknown.append(raw)
        elif value not in out:
            out.append(value)
    if unknown:
        warnings.append(
            f"{label}: valor(es) desconocido(s) ignorado(s): {', '.join(map(repr, unknown))} "
            f"(válidos: {', '.join(known)})"
        )
    return out
