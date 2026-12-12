"""Esquemas de entrada/salida de la API interna del servicio de IA."""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Any, Literal

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from app.assistant_schemas import AssistantRuntimeIn, TenantProfileIn
from app.menus_schemas import MenusIn, QuickRepliesOut

UUID_PATTERN = r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"


class Loose(BaseModel):
    """Modelo tolerante: ignora campos extra que la API pueda añadir."""

    model_config = ConfigDict(extra="ignore")


class TenantIn(Loose):
    id: str = Field(pattern=UUID_PATTERN)
    name: str = ""
    slug: str = ""
    bot_prompt: str | None = None
    public_catalog_url: str | None = None
    currency: str = "COP"
    timezone: str = "America/Bogota"


class LeadIn(Loose):
    id: str | None = Field(default=None, pattern=UUID_PATTERN)
    name: str | None = None
    phone: str | None = None
    status: str | None = None
    score: int | None = None
    preferences: dict[str, Any] = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)


class MessageIn(Loose):
    role: str
    content: str = ""
    created_at: str | None = None


class ConversationIn(Loose):
    id: str | None = Field(default=None, pattern=UUID_PATTERN)
    bot_paused: bool = False
    messages: list[MessageIn] = Field(default_factory=list)
    # Primer contacto con este cliente (None = se deduce: no hay respuestas previas del asistente).
    first_contact: bool | None = None
    # La API envió el aviso de privacidad justo antes de esta respuesta (no se repite ni se saluda).
    privacy_notice_sent: bool = False


class ShownListIn(Loose):
    """Última lista NUMERADA que vio el cliente (para «el primero», «el 3», «el último»).
    La API la guarda (`conversation_context.last_search`) y la devuelve en el turno siguiente."""

    ids: list[str] = Field(default_factory=list, max_length=20)
    at: str | None = None
    total: int | None = Field(default=None, ge=0)
    catalog_url: str | None = Field(default=None, max_length=2000)


class SpamCheckIn(Loose):
    # la API vio señales de spam en lo pendiente (dudoso): la IA decide con marcar_spam.
    category: str | None = None
    signals: list[str] = Field(default_factory=list, max_length=10)


class ContextIn(Loose):
    # lista numerada mostrada antes (opcional; API anterior → None).
    shown_list: ShownListIn | None = None
    # pista de spam (opcional; None = sin señales o API anterior).
    spam_check: SpamCheckIn | None = None
    shown_property_ids: list[str] = Field(default_factory=list)
    # Resúmenes opcionales (id, title, price, address, zone, city) de lo mostrado antes.
    shown_properties: list[dict[str, Any]] = Field(default_factory=list)
    # `<property_id>` = álbum de fotos enviado; `<property_id>:video` = video enviado.
    media_sent: list[str] = Field(default_factory=list)
    # Ids ya mostrados que HOY no están disponibles (inactiva, vendida, arrendada o
    # borrada). Opcional: la API también marca `available: false` en `shown_properties`.
    unavailable_property_ids: list[str] = Field(default_factory=list)


class AppointmentIn(Loose):
    id: str | None = None
    scheduled_at: str = ""
    status: str = ""
    property_id: str | None = None
    property_title: str | None = None
    # False si la propiedad de la cita dejó de estar activa; None = sin dato/propiedad.
    property_available: bool | None = None
    # respuesta del cliente al recordatorio de 24 h (`not_requested` · `pending` ·
    # `confirmed` · `declined`). Una cita recién cancelada por un NO llega con status `cancelled`.
    client_confirmation: str | None = None
    client_confirmation_at: str | None = None
    # veces que ya se reprogramó (tope `max_reschedules` del nodo Agendamiento).
    rescheduled_count: int | None = Field(default=None, ge=0)


class InboundIn(Loose):
    text: str = ""
    media_descriptions: list[str] = Field(default_factory=list)
    sender_name: str | None = None
    phone: str | None = None  # E.164; necesario para crear/actualizar el lead por teléfono

    @model_validator(mode="after")
    def _not_empty(self) -> InboundIn:
        if not self.text.strip() and not self.media_descriptions:
            raise ValueError("inbound requiere text o media_descriptions")
        return self


class MemoryIn(Loose):
    """Memoria persistida del lead (la arma la API, SOLO con datos de este lead)."""

    summary: str | None = Field(default=None, max_length=60_000)
    # Perfil estructurado (agent/memory.py: PROFILE_KEYS). Se normaliza al leerlo.
    profile: dict[str, Any] = Field(default_factory=dict)
    summarized_through: str | None = None
    # Mensajes de este lead que NO van en `conversation.messages` (anteriores a la ventana).
    messages_total: int = Field(default=0, ge=0)
    messages_not_in_window: int = Field(default=0, ge=0)


class ChannelIn(Loose):
    """Canal del turno (opcional; sin él = WhatsApp, como antes)."""

    type: Literal["whatsapp", "instagram", "messenger"] = "whatsapp"
    # False en Instagram/Messenger mientras el cliente no dé su teléfono.
    has_phone: bool = True
    handle: str | None = Field(default=None, max_length=120)


# -- Proveedores del modelo -------------------------------------------------


class LLMLinkIn(BaseModel):
    """Un eslabón de la cadena: proveedor, modelo y clave de la inmobiliaria (nunca se registra)."""

    model_config = ConfigDict(extra="ignore")

    provider: Literal["deepseek", "openai", "anthropic", "gemini"]
    model: str = Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9._:/@-]+$")
    api_key: str = Field(min_length=1, max_length=500, repr=False)
    # Solo https (la clave viaja a esa URL). Vacío/null = la oficial del proveedor.
    base_url: str | None = Field(default=None, max_length=300, pattern=r"^https://[^\s]+$")

    @field_validator("base_url", mode="before")
    @classmethod
    def _empty_base(cls, v: Any) -> Any:
        return None if v == "" else v


class LLMConfigIn(BaseModel):
    """`llm`: cadena de respaldo en orden de prioridad (1 a 4). Null = configuración por entorno."""

    model_config = ConfigDict(extra="ignore")

    chain: list[LLMLinkIn] = Field(min_length=1, max_length=4)


class AgentRunIn(Loose):
    tenant: TenantIn
    channel: ChannelIn = Field(default_factory=ChannelIn)
    lead: LeadIn | None = None
    conversation: ConversationIn = Field(default_factory=ConversationIn)
    context: ContextIn = Field(default_factory=ContextIn)
    memory: MemoryIn = Field(default_factory=MemoryIn)
    appointments: list[AppointmentIn] = Field(default_factory=list)
    rag_context: str | None = None
    inbound: InboundIn
    now: dt.datetime
    # Credencial opaca del turno (firmada por la API): acota `consultar_historial` a ESTE
    # lead/conversación. Nunca se muestra al modelo; se reenvía tal cual en `X-Bot-Turn`.
    turn_token: str | None = Field(default=None, max_length=2000)
    # Asistente configurable: versión publicada o borrador en prueba, ya compilada por la API.
    # Opcional: sin él se usan los valores por defecto de cada nodo (comportamiento de siempre).
    # Se acepta también como `assistant` (nombre del diseño).
    assistant_config: AssistantRuntimeIn | None = Field(
        default=None, validation_alias=AliasChoices("assistant_config", "assistant")
    )
    # Datos de la inmobiliaria para presentarse (saludo, horario, zona, catálogo, privacidad).
    tenant_profile: TenantProfileIn | None = None
    # proveedores y modelos de la inmobiliaria (cadena de respaldo). Null = entorno.
    llm: LLMConfigIn | None = None
    # menús de opciones de la inmobiliaria (null = apagado: la respuesta es solo texto).
    menus: MenusIn | None = None

    # Interno: avisos de lectura de la petición (bloques ilegibles que se ignoraron).
    input_warnings: list[str] = Field(default_factory=list, max_length=20)

    @model_validator(mode="before")
    @classmethod
    def _tolerant_blocks(cls, data: Any) -> Any:
        """Un `assistant_config` o `tenant_profile` ilegible no tumba el turno: se ignora, se usan
        los valores por defecto y la respuesta lo avisa en `warnings` (la API ya validó con Zod)."""
        if not isinstance(data, dict):
            return data
        data = dict(data)
        if data.get("assistant_config") is None and "assistant" in data:
            data["assistant_config"] = data.pop("assistant")
        notes: list[str] = []
        for key, model in (
            ("assistant_config", AssistantRuntimeIn),
            ("tenant_profile", TenantProfileIn),
            ("llm", LLMConfigIn),
            ("menus", MenusIn),
        ):
            raw = data.get(key)
            if raw is None:
                continue
            try:
                model.model_validate(raw)
            except ValidationError as exc:
                paths = sorted(
                    {".".join(str(p) for p in e["loc"]) or "(raíz)" for e in exc.errors()}
                )
                notes.append(
                    f"{key} ilegible ({', '.join(paths[:5])}): se usaron los valores por defecto"
                )
                data[key] = None
        data["input_warnings"] = notes
        return data

    @field_validator("now")
    @classmethod
    def _aware(cls, v: dt.datetime) -> dt.datetime:
        return v if v.tzinfo else v.replace(tzinfo=dt.UTC)


class MediaOut(BaseModel):
    property_id: str
    urls: list[str]
    type: Literal["image", "video"] = "image"


class ShownListOut(BaseModel):
    ids: list[str]
    at: str | None = None
    total: int | None = None
    catalog_url: str | None = None


class ContextUpdateOut(BaseModel):
    shown_property_ids: list[str]
    shown_properties: list[dict[str, Any]]
    media_sent: list[str]
    # la lista numerada vigente (la nueva de este turno o la anterior sin cambios).
    shown_list: ShownListOut | None = None


class AttemptOut(BaseModel):
    """Un proveedor probado en el turno. `error`: auth, rate_limit, server, timeout,
    connection o bad_request (None si su última llamada respondió)."""

    provider: str
    model: str
    ok: bool
    error: str | None = None
    rounds: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    tokens_thought: int = 0
    tokens_cached: int = 0


class UsageOut(BaseModel):
    """Consumo del turno (la API lo registra por inmobiliaria y versión). Los totales son la
    suma de todos los intentos y `model`/`provider` los del que dio la respuesta final."""

    tokens_in: int = 0
    # Salida facturable: respuesta + razonamiento (como antes). `tokens_thought` es la parte de
    # razonamiento y `tokens_cached` la parte de la entrada servida desde la caché del modelo.
    tokens_out: int = 0
    tokens_thought: int = 0
    tokens_cached: int = 0
    model: str = ""
    rounds: int = 0  # llamadas al modelo en el turno
    tool_calls: int = 0
    duration_ms: int = 0
    deadline_hit: bool = False  # se venció el plazo del turno (respuesta de contingencia)
    provider: str = ""  # el que respondió ("" si ninguno)
    attempts: list[AttemptOut] = Field(default_factory=list)


class AssistantVersionOut(BaseModel):
    id: str | None = None
    number: int | None = None
    mode: str = "published"


class MemoryUpdateOut(BaseModel):
    # Perfil completo YA fusionado (sin pérdida) con lo aprendido en este turno.
    profile: dict[str, Any] = Field(default_factory=dict)


class SecurityOut(BaseModel):
    """Intento de manipulación detectado en el turno (la API lo deja en el monitor y cuenta
    para el antiabuso). Nunca lleva el texto del cliente: solo tipos y origen."""

    injection_attempt: bool = False
    # override_rules · role_change · prompt_extraction · false_authority · private_data ·
    # data_tampering · encoded
    kinds: list[str] = Field(default_factory=list)
    # text · audio · image · document
    sources: list[str] = Field(default_factory=list)
    # El filtro de salida reemplazó la respuesta: prompt_heading · tool_name · prompt_copy.
    output_blocked: str | None = None


class AgentRunOut(BaseModel):
    reply_text: str
    media: list[MediaOut] = Field(default_factory=list)
    actions_performed: list[str] = Field(default_factory=list)
    escalated: bool = False
    context_update: ContextUpdateOut
    memory_update: MemoryUpdateOut | None = None
    usage: UsageOut
    tool_trace: list[dict[str, Any]] = Field(default_factory=list)
    # razonamiento del proveedor (si lo entrega), recortado a 4000 caracteres. Solo para la
    # traza interna de la Bandeja: nunca se envía al cliente ni vuelve a la IA como historial.
    reasoning: str | None = None
    # "bot_paused" si no se ejecutó (o el asistente pausó la conversación); "no_reply" si
    # el asistente decidió que el turno no necesita respuesta (sin pausar ni escalar: la API no
    # envía nada y no lo cuenta como falla); "model_unavailable" (modelo caído o llamada vencida)
    # o "deadline_exceeded" (plazo del turno) si se devolvió el mensaje de contingencia.
    skipped_reason: str | None = None
    # con "no_reply", por qué (interno: traza de la Bandeja y monitor; nunca al cliente).
    no_reply_reason: str | None = None
    fallback: bool = False
    # Avisos de configuración (textos recortados al límite, nodos ilegibles…) para el monitor.
    warnings: list[str] = Field(default_factory=list)
    # Versión del asistente con la que se respondió (eco de `assistant_config.version`).
    assistant_version: AssistantVersionOut | None = None
    # solo si hubo un intento de manipulación o el filtro de salida actuó.
    security: SecurityOut | None = None
    # menú de opciones a enviar con la respuesta (la API lo arma con los textos de la
    # inmobiliaria: botones/lista por la API oficial, menú numerado por QR).
    quick_replies: QuickRepliesOut | None = None


# --- Memoria: resumen acumulado -----------------------------------------------------


class SummaryMessageIn(Loose):
    role: str
    content: str = Field(default="", max_length=20_000)
    created_at: str | None = None


class SummarizeTenantIn(Loose):
    id: str = Field(pattern=UUID_PATTERN)
    name: str = ""
    timezone: str = "America/Bogota"


class SummarizeIn(Loose):
    tenant: SummarizeTenantIn
    previous_summary: str | None = Field(default=None, max_length=60_000)
    profile: dict[str, Any] = Field(default_factory=dict)
    messages: list[SummaryMessageIn] = Field(min_length=1, max_length=400)
    # misma cadena que el agente. Null = configuración por entorno.
    llm: LLMConfigIn | None = None


class SummarizeOut(BaseModel):
    summary: str
    profile: dict[str, Any]
    usage: UsageOut
    # true: el modelo falló o devolvió algo inválido; `summary` es el determinista (sin pérdida).
    fallback: bool = False


# --- Utilidades multimodales / texto -------------------------------------------------


class TranscribeIn(BaseModel):
    audio_base64: str = Field(min_length=1, max_length=40_000_000)
    mime_type: str = "audio/ogg"
    # cadena de la plataforma (Consola › IA); null = las claves del servidor.
    llm: LLMConfigIn | None = None
    # quién transcribe (Configuración › Bandeja): `own` = la transcripción propia del
    # servidor y, si falla, la cadena; `own_only` = el audio nunca sale del servidor; `cloud` =
    # solo los proveedores de IA.
    transcriber: Literal["own", "own_only", "cloud"] = "own"
    # ciudades y barrios del inventario (de los datos de la inmobiliaria), bien escritos.
    vocabulary: list[Annotated[str, Field(max_length=80)]] = Field(
        default_factory=list, max_length=60
    )


class DescribeIn(BaseModel):
    image_base64: str = Field(min_length=1, max_length=40_000_000)
    mime_type: str = "image/jpeg"
    caption: str = ""
    llm: LLMConfigIn | None = None
    max_chars: int = Field(default=600, ge=100, le=2000)


class DocumentIn(BaseModel):
    """Documento del cliente. `text` (ya extraído por la API, recortado) o `pdf_base64`
    (PDF escaneado, sin texto). Devuelve un resumen corto."""

    text: str | None = Field(default=None, max_length=60_000)
    pdf_base64: str | None = Field(default=None, max_length=40_000_000)
    filename: str = Field(default="", max_length=300)
    llm: LLMConfigIn | None = None
    max_chars: int = Field(default=900, ge=100, le=3000)

    @model_validator(mode="after")
    def _one_source(self) -> DocumentIn:
        if not (self.text or "").strip() and not self.pdf_base64:
            raise ValueError("document requiere text o pdf_base64")
        return self


class ToJpegIn(BaseModel):
    """Foto (WebP/PNG/AVIF…) → JPEG para Instagram. Sin IA: solo conversión."""

    image_base64: str = Field(min_length=1, max_length=40_000_000)
    max_side: int = Field(default=1440, ge=320, le=4096)
    quality: int = Field(default=82, ge=40, le=95)


class ExtractPropertyIn(BaseModel):
    text: str = Field(min_length=1, max_length=10_000)


class ModerateListingIn(BaseModel):
    """Anuncio a revisar: solo texto y cifras, sin fotos ni datos personales."""

    title: str = Field(min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=12_000)
    amenities: list[str] = Field(default_factory=list, max_length=80)
    property_type: str = Field(max_length=40)
    operation_type: str = Field(max_length=40)
    price: float = 0
    rent_price: float | None = None
    currency: str = Field(default="COP", max_length=8)
    city: str = Field(default="", max_length=120)
    total_area: float | None = None
    built_area: float | None = None
    bedrooms: int | None = None
    bathrooms: float | None = None


class GenerateBotPromptIn(BaseModel):
    text: str = Field(min_length=1, max_length=15_000)
    tenant_name: str = ""


class EmbeddingsIn(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=128)
    # `document` para indexar fragmentos RAG, `query` para la consulta de búsqueda.
    task: Literal["document", "query"] = "document"


class ChunkIn(BaseModel):
    text: str = Field(min_length=1, max_length=2_000_000)
    max_chars: int = Field(default=1000, ge=200, le=4000)
    overlap: int = Field(default=150, ge=0, le=1000)


# --- Chat del dashboard (text-to-SQL) ------------------------------------------------


class DashboardSqlIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    question: str = Field(min_length=1, max_length=2000)
    # Descripción del esquema permitido (la arma la API con su lista blanca de tablas).
    schema_text: str = Field(alias="schema", min_length=1, max_length=20_000)
    timezone: str = "America/Bogota"
    now: str = Field(min_length=10, max_length=40)
    tenant_name: str = Field(default="", max_length=200)
    # Cadena de modelos del panel; sin ella, la IA usa su configuración por entorno.
    llm: LLMConfigIn | None = None


class DashboardAnswerIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    sql: str = Field(min_length=1, max_length=5000)
    columns: list[str] = Field(default_factory=list, max_length=100)
    rows: list[dict[str, Any]] = Field(default_factory=list, max_length=100)
    row_count: int = Field(default=0, ge=0)
    timezone: str = "America/Bogota"
    llm: LLMConfigIn | None = None
