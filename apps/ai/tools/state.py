"""Estado efímero de UNA ejecución del agente (sin persistencia entre peticiones)."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from typing import Any

from agent.memory import merge_profile

MAX_ALBUM_URLS = 10
MAX_SHOWN_IDS = 20
MAX_SHOWN_SUMMARIES = 10

_URL_RE = re.compile(r"^https?://.+\..+")


def valid_url(url: object) -> bool:
    return isinstance(url, str) and bool(_URL_RE.match(url))


@dataclass
class MediaItem:
    property_id: str
    urls: list[str]
    type: str = "image"  # image | video

    def as_dict(self) -> dict[str, Any]:
        return {"property_id": self.property_id, "urls": self.urls, "type": self.type}


@dataclass
class ToolTraceEntry:
    name: str
    args: dict[str, Any]
    success: bool
    duration_ms: int
    summary: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "args": self.args,
            "success": self.success,
            "duration_ms": self.duration_ms,
            "summary": self.summary,
        }


@dataclass
class RunState:
    """Datos de entrada del turno + resultados acumulados por las tools."""

    tenant_id: str
    phone: str | None = None
    lead_id: str | None = None
    lead_name: str | None = None
    conversation_id: str | None = None
    appointments: list[dict[str, Any]] = field(default_factory=list)
    shown_property_ids: list[str] = field(default_factory=list)
    shown_properties: list[dict[str, Any]] = field(default_factory=list)
    media_sent: set[str] = field(default_factory=set)
    # Propiedades ya mostradas que la API reporta como NO disponibles en este turno.
    unavailable_property_ids: set[str] = field(default_factory=set)
    # Memoria: perfil del lead (persistido por la API) + lo aprendido en este turno.
    profile: dict[str, Any] = field(default_factory=dict)
    # hora del turno (ISO), última lista numerada mostrada ({ids, at, total, catalog_url}) y
    # pistas del historial para no repetirse (última pregunta, «te aviso» ya prometido).
    now: str | None = None
    shown_list: dict[str, Any] | None = None
    last_questions: list[str] = field(default_factory=list)
    promised_notify: bool = False
    # lo que escribió el cliente en este turno (sin_respuesta no vale si pregunta o pide).
    inbound_text: str = ""

    # Resultados del turno
    properties_seen: dict[str, dict[str, Any]] = field(default_factory=dict)
    media_queue: list[MediaItem] = field(default_factory=list)
    actions: list[str] = field(default_factory=list)
    escalated: bool = False
    # el asistente decidió no contestar (pausar_conversacion): motivo y detalle internos.
    agent_paused: dict[str, str] | None = None
    # el asistente decidió que este turno no necesita respuesta (`sin_respuesta`): sin
    # pausa ni escalación; solo el motivo interno para la traza y el monitor.
    no_reply: dict[str, str] | None = None
    # fichas pedidas en este turno (`ver_propiedad`), búsquedas hechas y si alguna ya amplió
    # los filtros (no se vuelve a buscar en el mismo turno), y lo último de cada búsqueda.
    detailed_ids: list[str] = field(default_factory=list)
    search_calls: int = 0
    search_widened: bool = False
    last_search_meta: dict[str, Any] = field(default_factory=dict)
    # menús de la inmobiliaria (`MenusIn` o None), cupos que devolvió la agenda en ESTE
    # turno (`start` ISO → etiqueta) y el menú pedido con `ofrecer_opciones`.
    menus: Any = None
    offered_slots: dict[str, str] = field(default_factory=dict)
    quick_replies: dict[str, Any] | None = None
    trace: list[ToolTraceEntry] = field(default_factory=list)
    tool_cache: dict[str, dict[str, Any]] = field(default_factory=dict)
    started: float = field(default_factory=time.monotonic)

    def learn(self, patch: dict[str, Any]) -> None:
        """Fusiona en el perfil del lead (sin pérdida) un dato aprendido en este turno."""
        self.profile = merge_profile(self.profile, patch)

    def record_action(self, action: str) -> None:
        if action not in self.actions:
            self.actions.append(action)

    def is_unavailable(self, property_id: str | None) -> bool:
        """True si la propiedad no se puede ofrecer/agendar (salvo que la búsqueda de ESTE turno
        la haya devuelto: la búsqueda solo trae activas, así que manda ese dato más fresco)."""
        return bool(
            property_id
            and property_id in self.unavailable_property_ids
            and property_id not in self.properties_seen
        )

    def tools_used(self) -> list[str]:
        return [t.name for t in self.trace]

    def total_calls(self) -> int:
        return len(self.trace)


def sent_media_count(media_sent: set[str], property_id: str, *, video_only: bool = False) -> int:
    """Archivos de una propiedad ya enviados en la conversación. La API guarda una clave por
    archivo en `context.media_sent`: `<id>:i:<huella>` (foto) o `<id>:v:<huella>` (video). Las
    claves viejas (`<id>`, `<id>:video`) no cuentan: la selección de la inmobiliaria es nueva."""
    kinds = ("v",) if video_only else ("i", "v")
    prefixes = tuple(f"{property_id}:{k}:" for k in kinds)
    return sum(1 for key in media_sent if key.startswith(prefixes))
