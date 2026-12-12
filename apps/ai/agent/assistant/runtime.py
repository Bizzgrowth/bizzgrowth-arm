"""Resuelve la configuración efectiva del asistente para UN turno.

Entrada: `assistant_config` (opcional, lo compila la API desde la versión publicada o el borrador),
`tenant_profile` (opcional) y los datos de siempre de `tenant`. Salida: `Assistant`, con cada nodo
ya validado (tolerante por nodo), herramientas permitidas, temperatura, límites dentro de los
rangos del diseño (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §5 y §10) y los avisos.

Sin bloque se usan los valores por defecto de cada nodo, que reproducen el comportamiento de
siempre (3 propiedades, RAG 2000, historial 4000/40, `bot_prompt` como instrucciones adicionales).

Los valores de las listas y enums son los de contracts (`app/assistant_vocabulary.py`); los nombres
viejos se traducen y lo desconocido se descarta CON aviso (en `warnings` y en el log del turno).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from agent.assistant.nodes import normalize_nodes, read_nodes, short_repr
from agent.assistant.text import clip, safe_url
from app.assistant_schemas import (
    AssistantRuntimeIn,
    EscalationNode,
    HoursNode,
    KnowledgeNode,
    MemoryNode,
    QualificationNode,
    RemindersNode,
    RulesNode,
    SchedulingNode,
    SearchNode,
    StyleNode,
    TenantProfileIn,
    VersionIn,
    WelcomeNode,
    WorkingHoursIn,
)
from app.assistant_vocabulary import ASSISTANT_TOOLS, RUNTIME_MODES, canonical_list
from app.constants import (
    AFTER_HOURS_GUIDE_MAX_CHARS,
    AGENT_CREATIVITY_TEMPERATURE,
    AGENT_TEMPERATURE_MAX,
    AGENT_TEMPERATURE_MIN,
    ASSISTANT_NAME_MAX_CHARS,
    ASSISTANT_SCHEMA_VERSION,
    ESCALATION_GUIDE_MAX_CHARS,
    EXTRA_INSTRUCTIONS_MAX_CHARS,
    FREE_TEXT_TOTAL_MAX_CHARS,
    GREETING_GUIDE_MAX_CHARS,
    HISTORY_MAX_MESSAGES_CAP,
    HISTORY_TOKEN_BUDGET_RANGE,
    MAX_PROPERTIES_RANGE,
    MEMORY_DEPTH,
    RAG_MAX_CHARS_RANGE,
)
from tools.declarations import DECLARATIONS

logger = logging.getLogger(__name__)

# Orden estable de las herramientas (el de las declaraciones).
KNOWN_TOOLS = [d["name"] for d in DECLARATIONS]
# Garantías: escalar (N7, Ley 1581), memoria (N9) y registro del lead siempre disponibles.
ALWAYS_TOOLS = frozenset({"actualizar_lead", "crear_escalacion", "consultar_historial"})
SEARCH_TOOLS = frozenset({"buscar_propiedades", "enviar_media"})
SCHEDULING_TOOLS = frozenset({"consultar_disponibilidad", "solicitar_cita"})
# («Empleado IA»): ficha, datos de la inmobiliaria y pausa; «sin respuesta». Las
# permiten los nodos, pero NO son garantías: si la API manda su lista y no las trae (API anterior,
# que no entiende `skipped_reason="no_reply"`), quedan apagadas.
EMPLOYEE_TOOLS = frozenset(
    {"ver_propiedad", "info_inmobiliaria", "pausar_conversacion", "sin_respuesta", "marcar_spam"}
)
# búsqueda en los documentos de Conocimiento, solo con el nodo encendido y el bloque de la API
# (que la quita del turno si no hay documentos listos y visibles).
KNOWLEDGE_TOOLS = frozenset({"buscar_conocimiento"})
# Herramientas que escriben en la API (no se ejecutan pasado el plazo del turno), incluidas las de
# (reprogramar_cita y confirmar_asistencia).
WRITE_TOOLS = frozenset(
    {
        "actualizar_lead",
        "crear_escalacion",
        "solicitar_cita",
        "cancelar_cita",
        "reprogramar_cita",
        "confirmar_asistencia",
        "pausar_conversacion",
        "marcar_spam",
    }
)


@dataclass
class Assistant:
    """Configuración efectiva del turno (inmutable una vez resuelta)."""

    from_block: bool
    version: VersionIn | None
    tenant_name: str
    timezone: str
    welcome: WelcomeNode
    hours: HoursNode
    qualification: QualificationNode
    search: SearchNode
    scheduling: SchedulingNode
    reminders: RemindersNode
    escalation: EscalationNode
    knowledge: KnowledgeNode
    memory: MemoryNode
    rules: RulesNode
    style: StyleNode
    assistant_name: str = ""
    greeting: str = ""
    after_hours_guide: str = ""
    escalation_guide: str = ""
    extra_instructions: str = ""
    working_hours: WorkingHoursIn | None = None
    list_url: str | None = None
    property_url: str | None = None  # con `{id}`
    privacy_policy_url: str | None = None
    tools: list[str] = field(default_factory=list)
    temperature: float = AGENT_CREATIVITY_TEMPERATURE[3]
    max_properties: int = 3
    rag_max_chars: int = 2000
    history_token_budget: int = 4000
    history_max_messages: int = 40
    warnings: list[str] = field(default_factory=list)

    def has_tool(self, name: str) -> bool:
        return name in self.tools

    @property
    def scheduling_on(self) -> bool:
        return self.scheduling.enabled and "solicitar_cita" in self.tools


def _clamp(value: float, bounds: tuple[float, float], label: str, warnings: list[str]) -> float:
    lo, hi = bounds
    if value < lo or value > hi:
        warnings.append(f"{label}: {value} fuera de rango, se usó {min(max(value, lo), hi)}")
    return min(max(value, lo), hi)


def _tools(
    block: AssistantRuntimeIn | None, nodes: dict[str, Any], warnings: list[str]
) -> list[str]:
    allowed = set(ALWAYS_TOOLS | SEARCH_TOOLS | EMPLOYEE_TOOLS)
    sch: SchedulingNode = nodes["scheduling"]
    if sch.enabled:
        allowed |= SCHEDULING_TOOLS
        if sch.allow_cancel:
            allowed.add("cancelar_cita")
        if sch.allow_reschedule:
            allowed.add("reprogramar_cita")
        rem: RemindersNode = nodes["reminders"]
        if rem.enabled and rem.ask_confirmation:
            allowed.add("confirmar_asistencia")
    knowledge: KnowledgeNode = nodes["knowledge"]
    if knowledge.enabled and block is not None:
        # Solo con el bloque (API con la ruta `search-knowledge`); una API anterior no la tiene.
        allowed |= KNOWLEDGE_TOOLS
    if block is not None and block.tools is not None:
        # La lista de la API solo puede RESTRINGIR lo que permiten los nodos; las garantías quedan.
        # Lo que no es de contracts se descarta con aviso.
        listed = canonical_list(block.tools, ASSISTANT_TOOLS, "tools", warnings)
        allowed = (allowed & set(listed)) | ALWAYS_TOOLS
    return [t for t in KNOWN_TOOLS if t in allowed]


def _catalog(block: AssistantRuntimeIn | None, base: str | None) -> tuple[str | None, str | None]:
    if block is not None and block.catalog is not None:
        list_url = safe_url(block.catalog.list_url)
        prop_url = safe_url(block.catalog.property_url)
        if prop_url and "{id}" not in prop_url:
            prop_url += "/{id}"
        if list_url or prop_url:
            return list_url, prop_url
    url = safe_url(base)
    if not url:
        return None, None
    # El listado público es /p/{slug}; la ficha, /p/{slug}/propiedades/{id} (corrige).
    if url.endswith("/propiedades"):
        return url[: -len("/propiedades")], url + "/{id}"
    return url, url + "/propiedades/{id}"


def resolve(
    *,
    tenant_name: str,
    timezone: str,
    bot_prompt: str | None = None,
    catalog_url: str | None = None,
    block: AssistantRuntimeIn | None = None,
    profile: TenantProfileIn | None = None,
    warnings: list[str] | None = None,
    extra_max_chars: int = EXTRA_INSTRUCTIONS_MAX_CHARS,
) -> Assistant:
    notes = list(warnings or [])
    if block is not None and block.schema_version > ASSISTANT_SCHEMA_VERSION:
        notes.append(
            f"assistant_config.schema_version {block.schema_version} más nueva que la soportada "
            f"({ASSISTANT_SCHEMA_VERSION}): se usa lo que se reconoce"
        )
    mode = block.version.mode if block is not None and block.version is not None else None
    if mode is not None and mode not in RUNTIME_MODES:
        notes.append(
            f"version.mode desconocido: {short_repr(mode)} (válidos: {', '.join(RUNTIME_MODES)})"
        )
    nodes = read_nodes(block.nodes if block else {}, notes)
    normalize_nodes(nodes, notes)
    prof = profile or TenantProfileIn()
    name = (prof.name or tenant_name or "").strip()
    welcome: WelcomeNode = nodes["welcome"]
    hours: HoursNode = nodes["hours"]
    rules: RulesNode = nodes["rules"]
    style: StyleNode = nodes["style"]

    greeting_src = welcome.greeting_guide if welcome.greeting_guide else prof.greeting
    extra_src = rules.extra_instructions if block is not None else bot_prompt
    extra_label = "rules.extra_instructions" if block is not None else "tenant.bot_prompt"
    a = Assistant(
        from_block=block is not None,
        version=block.version if block else None,
        tenant_name=name,
        timezone=(prof.timezone or timezone or "America/Bogota").strip(),
        **nodes,
        assistant_name=clip(
            welcome.assistant_name, ASSISTANT_NAME_MAX_CHARS, "welcome.assistant_name", notes
        ),
        greeting=clip(greeting_src, GREETING_GUIDE_MAX_CHARS, "welcome.greeting_guide", notes),
        after_hours_guide=clip(
            hours.after_hours_guide, AFTER_HOURS_GUIDE_MAX_CHARS, "hours.after_hours_guide", notes
        ),
        escalation_guide=clip(
            nodes["escalation"].client_message_guide,
            ESCALATION_GUIDE_MAX_CHARS,
            "escalation.client_message_guide",
            notes,
        ),
        extra_instructions=clip(extra_src, extra_max_chars, extra_label, notes, multiline=True),
        working_hours=hours.team_hours or prof.working_hours,
        privacy_policy_url=safe_url(prof.privacy_policy_url),
        warnings=notes,
    )
    a.list_url, a.property_url = _catalog(block, prof.catalog_url or catalog_url)
    if not nodes["search"].catalog_link:
        a.list_url = a.property_url = None
    a.tools = _tools(block, nodes, notes)

    free = [a.greeting, a.after_hours_guide, a.escalation_guide, a.extra_instructions]
    free += [n.text for n in rules.never_say] + list(rules.out_of_scope)
    free += [q for q in nodes["qualification"].custom_questions]
    free += [x for e in (style.examples or []) for x in (e.client, e.assistant)]
    total = sum(len(t) for t in free)
    if a.from_block and total > FREE_TEXT_TOTAL_MAX_CHARS:
        keep = max(0, len(a.extra_instructions) - (total - FREE_TEXT_TOTAL_MAX_CHARS))
        notes.append(
            f"textos libres: {total} caracteres en total (tope {FREE_TEXT_TOTAL_MAX_CHARS}); "
            f"las instrucciones adicionales se recortaron a {keep}"
        )
        a.extra_instructions = a.extra_instructions[:keep].rstrip()

    model = block.model if block else None
    if model is not None and model.temperature is not None:
        a.temperature = _clamp(
            model.temperature,
            (AGENT_TEMPERATURE_MIN, AGENT_TEMPERATURE_MAX),
            "model.temperature",
            notes,
        )
    else:
        a.temperature = AGENT_CREATIVITY_TEMPERATURE[style.creativity]

    limits = block.limits if block else None
    budget, max_msgs = MEMORY_DEPTH[nodes["memory"].depth]
    a.max_properties = int(
        _clamp(
            (limits.max_properties if limits and limits.max_properties else None)
            or nodes["search"].max_properties,
            MAX_PROPERTIES_RANGE,
            "limits.max_properties",
            notes,
        )
    )
    knowledge: KnowledgeNode = nodes["knowledge"]
    a.rag_max_chars = int(
        _clamp(
            (limits.rag_max_chars if limits and limits.rag_max_chars else None)
            or knowledge.max_context_chars,
            RAG_MAX_CHARS_RANGE,
            "limits.rag_max_chars",
            notes,
        )
    )
    a.history_token_budget = int(
        _clamp(
            (limits.history_token_budget if limits and limits.history_token_budget else None)
            or budget,
            HISTORY_TOKEN_BUDGET_RANGE,
            "limits.history_token_budget",
            notes,
        )
    )
    a.history_max_messages = max(
        1,
        min(
            int((limits.history_max_messages if limits else None) or max_msgs),
            HISTORY_MAX_MESSAGES_CAP,
        ),
    )
    return a


def resolve_payload(
    payload: Any, *, extra_max_chars: int = EXTRA_INSTRUCTIONS_MAX_CHARS
) -> Assistant:
    """Atajo para `AgentRunIn` (import diferido para no crear ciclos con app.schemas)."""
    t = payload.tenant
    assistant = resolve(
        tenant_name=t.name,
        timezone=t.timezone,
        bot_prompt=t.bot_prompt,
        catalog_url=t.public_catalog_url,
        block=payload.assistant_config,
        profile=payload.tenant_profile,
        warnings=list(payload.input_warnings),
        extra_max_chars=extra_max_chars,
    )
    if assistant.warnings:
        # Nada se pierde en silencio: los avisos van en la respuesta (`warnings`) y al log.
        v = assistant.version
        logger.warning(
            "asistente con avisos de configuración tenant=%s version=%s: %s",
            t.id,
            v.number if v and v.number is not None else "-",
            " | ".join(assistant.warnings),
        )
    return assistant
