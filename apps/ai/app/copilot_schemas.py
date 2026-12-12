"""Esquemas de `/copilot/run`: copiloto del equipo por WhatsApp.

La API arma TODO el contexto con datos de UNA inmobiliaria (referencias cortas P1, L1, E1, U1,
O1, A1 en lugar de ids) y la IA devuelve solo una INTENCIÓN en JSON que la API vuelve a
validar. La IA no toca la base ni decide la inmobiliaria.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

from app.schemas import UUID_PATTERN, LLMConfigIn, Loose, UsageOut

Row = dict[str, Any]
ShortText = Annotated[str, Field(max_length=4000)]


class CopilotTenantIn(Loose):
    id: str = Field(pattern=UUID_PATTERN)
    name: str = ""
    timezone: str = "America/Bogota"


class CopilotMemberIn(Loose):
    name: str = Field(default="", max_length=80)
    can_edit: bool = False


class CopilotMessageIn(Loose):
    text: ShortText = ""
    quoted_text: str | None = Field(default=None, max_length=4000)
    # el citado es una respuesta del copiloto a OTRA persona del grupo (solo contexto).
    quoted_for_other: bool = False
    images: int = Field(default=0, ge=0, le=50)


class CopilotHistoryIn(Loose):
    role: Literal["user", "assistant"]
    name: str | None = Field(default=None, max_length=80)
    text: ShortText = ""


class CopilotCapabilityIn(Loose):
    name: str = Field(max_length=40)
    # "query" = consulta que el sistema responde ya (sin SÍ); "change" = acción con SÍ.
    mode: Literal["query", "change"] = "change"
    # la configuración por chat describe sus áreas y claves (≈1 400 caracteres); con 600 el
    # servicio respondía 422 a todo turno de un administrador. La API lo comprueba en
    # `tests/modules/copilot/registro-limites.test.ts` (mismo tope).
    description: str = Field(default="", max_length=1500)
    params: str = Field(default="", max_length=1500)


class CopilotFieldIn(Loose):
    key: str = Field(max_length=40)
    label: str = Field(default="", max_length=80)


class CopilotDraftIn(Loose):
    """`mode = draft_reply`: preparar la respuesta al último mensaje del cliente de ese chat."""

    lead: str = Field(max_length=10)
    lead_name: str | None = Field(default=None, max_length=120)
    instructions: str | None = Field(default=None, max_length=2000)
    messages: list[CopilotHistoryIn] = Field(default_factory=list, max_length=40)


class CopilotRunIn(Loose):
    mode: Literal["turn", "draft_reply"] = "turn"
    tenant: CopilotTenantIn
    now: str = ""
    member: CopilotMemberIn = Field(default_factory=CopilotMemberIn)
    message: CopilotMessageIn = Field(default_factory=CopilotMessageIn)
    history: list[CopilotHistoryIn] = Field(default_factory=list, max_length=30)
    # 47 hoy: 80 deja margen; la API lo vigila (registro-limites.test.ts).
    capabilities: list[CopilotCapabilityIn] = Field(default_factory=list, max_length=80)
    editable_fields: list[CopilotFieldIn] = Field(default_factory=list, max_length=60)
    # estado REAL de las funciones para esta persona (imagenes, voz, nivel), en espanol.
    features: list[Annotated[str, Field(max_length=600)]] = Field(
        default_factory=list, max_length=20
    )
    # nombres de los destinos del equipo (grupos y números de los avisos) a los que se puede
    # enviar una imagen; SOLO nombres, nunca números (la API resuelve el destino real). Tope = el de
    # destinos por inmobiliaria (`AI_ALERT_MAX_TARGETS`, 20).
    team_destinations: list[Annotated[str, Field(max_length=120)]] = Field(
        default_factory=list, max_length=20
    )
    properties: list[Row] = Field(default_factory=list, max_length=80)
    # La API recorta a 60 (recientes + escalaciones + citas, `context.ts` leadsTotal); aquí, margen.
    leads: list[Row] = Field(default_factory=list, max_length=100)
    appointments: list[Row] = Field(default_factory=list, max_length=40)
    escalations: list[Row] = Field(default_factory=list, max_length=40)
    team: list[Row] = Field(default_factory=list, max_length=60)
    owners: list[Row] = Field(default_factory=list, max_length=100)
    pending: Row | None = None
    draft: CopilotDraftIn | None = None
    llm: LLMConfigIn | None = None


class CopilotOpOut(BaseModel):
    action: str
    params: Row = Field(default_factory=dict)


CopilotIntent = Literal[
    "answer",
    "show_property",
    "show_photos",
    "improve_message",
    "actions",
    "platform_only",
    "query",
]


# por qué una respuesta del modelo no sirvió (código fijo, sin texto del usuario).
InvalidReason = Literal[
    "bad_json",
    "unknown_intent",
    "unknown_ref",
    "action_not_allowed",
    "missing_text",
    "missing_changes",
    "field_not_editable",
    "no_ops",
    "bad_op",
]


class CopilotRunOut(BaseModel):
    # null = la IA falló o devolvió algo inválido: la API no responde en el grupo.
    intent: CopilotIntent | None = None
    text: str | None = None
    property: str | None = None
    # show_photos: números de las fotos a mostrar (1 = portada); vacío = resumen y enlace.
    photos: list[int] = Field(default_factory=list, max_length=10)
    lead: str | None = None
    ops: list[CopilotOpOut] = Field(default_factory=list)
    # Campos que la IA quiso cambiar y no se pueden por WhatsApp (fotos, propietario por id…).
    rejected_fields: list[str] = Field(default_factory=list)
    fallback: bool = False
    # Con fallback: "unavailable" = la IA no respondió; "invalid" = respondió algo que no sirve.
    error: Literal["unavailable", "invalid"] | None = None
    # con error "invalid", el motivo (tras el reintento con retroalimentación).
    invalid_reason: InvalidReason | None = None
    # operaciones que el modelo pidió y no se pueden (se hace el resto y se avisa).
    skipped_ops: int = 0
    # 1 = hubo un reintento con retroalimentación (el primer intento no sirvió).
    retries: int = 0
    usage: UsageOut = Field(default_factory=UsageOut)
