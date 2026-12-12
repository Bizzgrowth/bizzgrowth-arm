"""Bloque `assistant_config` y `tenant_profile` de `/agent/run` (asistente configurable).

Fuente de verdad: `packages/contracts/src/assistant/` (Zod, `assistantRuntimeSchema`); el diseño
está en docs/arquitectura/ASISTENTE-CONFIGURABLE.md §5. Aquí se replica SOLO lo que usa el servicio
de IA y en modo tolerante, porque la API ya validó con Zod y un desajuste no debe dejar mudo al
asistente. Los valores fijos (enums) salen de `app/assistant_vocabulary.py`, con los MISMOS nombres
que contracts (paridad vigilada por `tests/test_assistant_contract.py`):

- campos desconocidos se ignoran; números fuera de rango se ajustan al borde;
- cada nodo se valida por separado (`agent/assistant/runtime.py`): un campo con un valor inválido
  usa su valor por defecto (y si el nodo entero es ilegible, el nodo usa los suyos), siempre con
  aviso en `warnings`; el resto de la configuración se respeta;
- en las listas (preguntas, datos de la visita, motivos, campos de la ficha, herramientas) un
  valor desconocido se descarta CON aviso y los nombres viejos se traducen (alias);
- los textos libres NO se recortan aquí: el recorte al límite del contrato lo hace el resolvedor y
  queda avisado (nunca un corte silencioso).
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import AliasChoices, BaseModel, BeforeValidator, ConfigDict, Field

from app.assistant_vocabulary import (
    ADDRESS_AS,
    AFTER_HOURS_MODES,
    ANSWER_LENGTHS,
    DEFAULT_CARD_FIELDS,
    DEFAULT_ESCALATION_REASONS,
    DEFAULT_SCHEDULING_REQUIRED_DATA,
    EMOJI_LEVELS,
    KNOWLEDGE_PRECISIONS,
    KNOWLEDGE_USE_WHEN,
    LATE_CANCEL_NOTIFY,
    MEMORY_DEPTHS,
    NO_RESULTS_MODES,
    QUALIFICATION_STRATEGIES,
    REGIONAL_STYLES,
)

TEXT_HARD_MAX = 50_000  # defensa contra cuerpos enormes; el límite real lo aplica el resolvedor


class Loose(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


def _clamp(lo: float, hi: float, *, integer: bool = True):
    def fix(value: Any) -> Any:
        if value is None or isinstance(value, bool):
            return value
        number = float(value)
        number = min(max(number, lo), hi)
        return round(number) if integer else number

    return BeforeValidator(fix)


def IntIn(lo: int, hi: int) -> Any:  # noqa: N802 — alias de tipo
    return Annotated[int, _clamp(lo, hi)]


Text = Annotated[str, Field(max_length=TEXT_HARD_MAX)]
HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


class WorkingHoursIn(Loose):
    """Horario del equipo humano (Configuración › General). Días 0=domingo … 6=sábado."""

    start: str = Field(default="08:00", pattern=HHMM)
    end: str = Field(default="18:00", pattern=HHMM)
    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(
        default_factory=lambda: [1, 2, 3, 4, 5, 6], max_length=7
    )


class TenantProfileIn(Loose):
    """Datos de la inmobiliaria para presentarse (todo opcional; manda sobre `tenant`)."""

    name: str | None = Field(default=None, max_length=200)
    greeting: Text | None = None
    working_hours: WorkingHoursIn | None = None
    timezone: str | None = Field(default=None, max_length=64)
    catalog_url: str | None = Field(default=None, max_length=500)
    privacy_policy_url: str | None = Field(default=None, max_length=500)


# ------------------------------------------------------------------------------- nodos


class NodeIn(Loose):
    enabled: bool = True


class WelcomeNode(NodeIn):
    assistant_name: str | None = Field(default=None, max_length=TEXT_HARD_MAX)
    greeting_guide: Text | None = None
    mention_catalog: bool = False


class HoursNode(NodeIn):
    after_hours_mode: Literal[AFTER_HOURS_MODES] = "answer_and_promise"
    after_hours_guide: Text | None = None
    holidays_closed: bool = True
    # La API envía el horario del equipo, si AHORA está abierto y los días cerrados (festivos de
    # los próximos 14 días, calculados con business-days.ts: Python no duplica festivos).
    team_hours: WorkingHoursIn | None = None
    open_now: bool | None = None
    closed_dates: list[str] = Field(default_factory=list, max_length=400)


class QuestionIn(Loose):
    field: str = Field(validation_alias=AliasChoices("field", "campo"), max_length=60)
    required: bool = Field(default=False, validation_alias=AliasChoices("required", "obligatoria"))


def _default_questions() -> list[QuestionIn]:
    return [
        QuestionIn(field="operation", required=True),
        QuestionIn(field="location"),
        QuestionIn(field="budget"),
    ]


class QualificationNode(NodeIn):
    questions: list[QuestionIn] = Field(default_factory=_default_questions, max_length=50)
    custom_questions: list[Text] = Field(default_factory=list, max_length=50)
    strategy: Literal[QUALIFICATION_STRATEGIES] = "show_first"
    max_questions_per_message: IntIn(1, 2) = 1


class SearchNode(NodeIn):
    max_properties: IntIn(1, 5) = 3
    # (schema_version 2): listado numerado en UN mensaje (hasta `list_max`) y fotos solo de
    # la ficha que pide el cliente: `media_per_property` por propiedad, `media_per_turn` por turno.
    list_max: IntIn(1, 15) = 10
    auto_album: bool = False
    media_per_property: IntIn(0, 10) = 3
    media_per_turn: IntIn(0, 10) = 5
    # cuántas fotos/videos puede elegir quien publica (lo valida la API; aquí solo se acepta).
    assistant_media_max: IntIn(1, 70) = 10
    card_fields: list[str] = Field(default_factory=lambda: list(DEFAULT_CARD_FIELDS), max_length=20)
    catalog_link: bool = True
    no_results: Literal[NO_RESULTS_MODES] = "register_and_notify"


class SchedulingNode(NodeIn):
    duration_minutes: IntIn(30, 120) = 60
    buffer_minutes: IntIn(0, 60) = 15
    min_notice_hours: IntIn(1, 72) = 2
    horizon_days: IntIn(1, 60) = 14
    slots_to_offer: IntIn(2, 5) = 3
    # Nombres de contracts (`full_name`, `document_id`, …); los viejos se traducen en el resolvedor.
    required_data: list[str] = Field(
        default_factory=lambda: list(DEFAULT_SCHEDULING_REQUIRED_DATA), max_length=10
    )
    allow_reschedule: bool = True
    max_reschedules: IntIn(1, 3) = 2
    allow_cancel: bool = True
    offer_rebook_on_cancel: bool = True
    late_cancel_hours: IntIn(6, 72) = 24
    # False = agenda con los datos de quien escribe y pide los de los
    # acompañantes antes de la visita; True = no agenda hasta tener los de todos.
    companions_before_booking: bool = False


class RemindersNode(NodeIn):
    # las horas y el margen los aplica la API (job y plan de cada cita); la IA comunica el
    # plan que devuelve la herramienta al agendar (`reminders_note`), nunca horas fijas.
    # por defecto solo el final, 1 h antes, con el SÍ/NO; un NO no cancela solo.
    first_reminder: bool = False
    first_reminder_hours: IntIn(4, 72) = 24
    ask_confirmation: bool = True
    final_reminder: bool = True
    final_reminder_hours: IntIn(1, 3) = 1
    min_gap_hours: IntIn(1, 24) = 8
    decline_cancels: bool = False
    # la confirmación ofrece «Sí, voy» / «Reprogramar» (lo envía la API).
    offer_reschedule: bool = False
    late_cancel_notify: Literal[LATE_CANCEL_NOTIFY] = "advisor_and_admin"  # lo aplica la API


class EscalationNode(NodeIn):
    reasons: list[str] = Field(
        default_factory=lambda: list(DEFAULT_ESCALATION_REASONS), max_length=20
    )
    client_message_guide: Text | None = None
    pause_bot: bool = True
    keep_active_on_info: bool = True


class KnowledgeNode(NodeIn):
    # `precision`, `top_k` y el troceado los usa la API al recuperar; aquí solo el tope y el uso.
    precision: Literal[KNOWLEDGE_PRECISIONS] = "normal"
    # también los usa `buscar_conocimiento` (la API los vuelve a acotar).
    top_k: IntIn(1, 8) = 3
    max_context_chars: IntIn(500, 4000) = 2000
    use_when: Literal[KNOWLEDGE_USE_WHEN] = "when_relevant"


class MemoryNode(NodeIn):
    depth: Literal[MEMORY_DEPTHS] = "normal"


class NeverSayIn(Loose):
    text: Text = Field(validation_alias=AliasChoices("text", "texto"))
    block_in_output: bool = False  # lo aplica el filtro de salida de la API


class RulesNode(NodeIn):
    never_say: list[NeverSayIn] = Field(default_factory=list, max_length=100)
    out_of_scope: list[Text] = Field(default_factory=list, max_length=100)
    extra_instructions: Text | None = None


class ExampleIn(Loose):
    client: Text = Field(validation_alias=AliasChoices("client", "cliente", "user"))
    assistant: Text = Field(validation_alias=AliasChoices("assistant", "asistente"))


class StyleNode(NodeIn):
    address_as: Literal[ADDRESS_AS] = "tu"
    emojis: Literal[EMOJI_LEVELS] = "few"
    regional: Literal[REGIONAL_STYLES] = "colombian"
    length: Literal[ANSWER_LENGTHS] = "short"
    creativity: IntIn(1, 5) = 3
    # None = los ejemplos de tono de siempre; [] = sin ejemplos.
    examples: list[ExampleIn] | None = Field(default=None, max_length=50)


NODE_MODELS: dict[str, type[NodeIn]] = {
    "welcome": WelcomeNode,
    "hours": HoursNode,
    "qualification": QualificationNode,
    "search": SearchNode,
    "scheduling": SchedulingNode,
    "reminders": RemindersNode,
    "escalation": EscalationNode,
    "knowledge": KnowledgeNode,
    "memory": MemoryNode,
    "rules": RulesNode,
    "style": StyleNode,
}
# Nodos obligatorios (no se pueden apagar; un `enabled:false` se ignora y se avisa).
MANDATORY_NODES = frozenset(
    {"welcome", "hours", "search", "escalation", "memory", "rules", "style"}
)


# ------------------------------------------------------------------------------ bloque


class VersionIn(Loose):
    id: str | None = Field(default=None, max_length=64)
    number: int | None = None
    # `RUNTIME_MODES` de contracts; uno desconocido se conserva y se avisa (resolvedor).
    mode: str = Field(default="published", max_length=20)


class ModelIn(Loose):
    temperature: float | None = None


class LimitsIn(Loose):
    max_properties: int | None = None
    rag_max_chars: int | None = None
    history_token_budget: int | None = None
    history_max_messages: int | None = None


class CatalogIn(Loose):
    list_url: str | None = Field(default=None, max_length=500)
    property_url: str | None = Field(default=None, max_length=600)  # con `{id}`


class AssistantRuntimeIn(Loose):
    """Lo que compila la API (`compileRuntime`) a partir de la versión publicada o del borrador."""

    schema_version: int = 1
    version: VersionIn | None = None
    # Herramientas habilitadas (None = se derivan de los nodos). Nombres desconocidos se ignoran.
    tools: list[str] | None = Field(default=None, max_length=50)
    model: ModelIn | None = None
    limits: LimitsIn | None = None
    # Crudo: cada nodo se valida por separado en el resolvedor (tolerante por nodo).
    nodes: dict[str, Any] = Field(default_factory=dict)
    catalog: CatalogIn | None = None
