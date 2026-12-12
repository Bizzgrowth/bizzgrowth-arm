"""Tools del agente (búsqueda, ficha, lead, escalación, citas, media, inmobiliaria y pausa)
sobre el bot-gateway.

Lógica reutilizada del bot legado (`tools/search.py`, `appointment.py`, `lead.py`, `media.py`),
pero sin acceso directo a la base ni a WhatsApp: todo pasa por `GatewayClient`.
Las notificaciones (asesor, propietario) las envía la API; aquí solo se invoca el endpoint.
"""

from __future__ import annotations

import json
import time
from typing import Any

from tools.gateway import GatewayClient
from tools.runtime.appointment_changes import AppointmentChangeTools
from tools.runtime.appointments import AppointmentTools
from tools.runtime.common import (
    ACTIVE_APPOINTMENT_STATUSES,
    CLOSE_SUGGESTION_NOTE,
    CLOSING_STATUSES,
    DATE_RE,
    DEDUP_TOOLS,
    ESCALATION_INFO_NOTE,
    ESCALATION_NOTE,
    HISTORY_ITEM_CHARS,
    HISTORY_PAGE_SIZE,
    HISTORY_ROLES,
    ISO8601,
    PROPERTY_NOT_AVAILABLE,
    UNAVAILABLE_MESSAGE,
    VALID_LEAD_STATUSES,
    VALID_OPERATION_TYPES,
    VALID_PRIORITIES,
    VALID_PROPERTY_TYPES,
    VALID_REASONS,
    _short,
    clean_properties,
    compact_property,
    logger,
    property_summary,
    slots_message,
    slots_text,
    trim_ids,
)
from tools.runtime.employee import EmployeeTools
from tools.runtime.knowledge import KnowledgeTools, knowledge_params
from tools.runtime.menus import MenuTools
from tools.runtime.search_lead import SearchLeadTools
from tools.runtime.spam import SpamTools
from tools.state import (
    MAX_ALBUM_URLS,
    MediaItem,
    RunState,
    ToolTraceEntry,
    sent_media_count,
    valid_url,
)

__all__ = [
    "ACTIVE_APPOINTMENT_STATUSES",
    "CLOSE_SUGGESTION_NOTE",
    "CLOSING_STATUSES",
    "DATE_RE",
    "DEDUP_TOOLS",
    "ESCALATION_INFO_NOTE",
    "ESCALATION_NOTE",
    "HISTORY_ITEM_CHARS",
    "HISTORY_PAGE_SIZE",
    "HISTORY_ROLES",
    "ISO8601",
    "PROPERTY_NOT_AVAILABLE",
    "UNAVAILABLE_MESSAGE",
    "VALID_LEAD_STATUSES",
    "VALID_OPERATION_TYPES",
    "VALID_PRIORITIES",
    "VALID_PROPERTY_TYPES",
    "VALID_REASONS",
    "ToolRuntime",
    "clean_properties",
    "compact_property",
    "logger",
    "property_summary",
    "slots_message",
    "slots_text",
    "trim_ids",
]


class ToolRuntime(
    SearchLeadTools,
    AppointmentTools,
    AppointmentChangeTools,
    EmployeeTools,
    MenuTools,
    SpamTools,
    KnowledgeTools,
):
    """Ejecuta las tools de un turno. Una instancia por petición `/agent/run`."""

    def __init__(
        self,
        gateway: GatewayClient,
        state: RunState,
        *,
        max_properties: int = 3,
        list_max: int = 10,
        media_per_property: int = 3,
        media_per_turn: int = 5,
        knowledge: dict[str, Any] | None = None,
    ) -> None:
        self.gw = gateway
        self.state = state
        # precisión, fragmentos y tope del nodo Conocimiento para `buscar_conocimiento`.
        self.knowledge = knowledge
        # Fichas con 🏠 por respuesta (nodo Búsqueda) y, inmuebles del listado numerado.
        self.max_properties = max_properties
        self.list_max = max(1, min(list_max, 15))
        # fotos por propiedad y por turno (la API también recorta: defensa en profundidad).
        self.media_per_property = max(0, min(media_per_property, MAX_ALBUM_URLS))
        self.media_per_turn = max(0, min(media_per_turn, MAX_ALBUM_URLS))

    @classmethod
    def for_assistant(cls, gateway: GatewayClient, state: RunState, assistant: Any) -> ToolRuntime:
        """Runtime con los límites del nodo Búsqueda de la configuración del turno."""
        search = assistant.search
        return cls(
            gateway,
            state,
            max_properties=assistant.max_properties,
            list_max=search.list_max,
            media_per_property=search.media_per_property,
            media_per_turn=search.media_per_turn,
            knowledge=knowledge_params(assistant),
        )

    # ------------------------------------------------------------------ dispatch

    def available_tools(self) -> list[str]:
        return [
            "buscar_propiedades",
            "ver_propiedad",
            "info_inmobiliaria",
            "actualizar_lead",
            "crear_escalacion",
            "consultar_disponibilidad",
            "solicitar_cita",
            "reprogramar_cita",
            "cancelar_cita",
            "confirmar_asistencia",
            "enviar_media",
            "consultar_historial",
            "pausar_conversacion",
            "sin_respuesta",
            "marcar_spam",
            "buscar_conocimiento",
        ]

    async def execute(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        args = dict(args or {})
        t0 = time.monotonic()
        cache_key = f"{name}:{json.dumps(args, sort_keys=True, ensure_ascii=False, default=str)}"
        if name in DEDUP_TOOLS and cache_key in self.state.tool_cache:
            result = self.state.tool_cache[cache_key]
        else:
            handler = getattr(self, f"_tool_{name}", None)
            if handler is None:
                result = {"success": False, "error": f"Herramienta desconocida: {name}"}
            else:
                try:
                    result = await handler(**args)
                except TypeError as exc:  # argumentos inválidos del modelo
                    result = {"success": False, "error": f"Argumentos inválidos: {exc}"}
                except Exception as exc:  # noqa: BLE001 — una tool nunca debe tumbar el turno
                    logger.exception("tool %s falló", name)
                    result = {"success": False, "error": f"{type(exc).__name__}: {exc}"}
            if name in DEDUP_TOOLS:
                self.state.tool_cache[cache_key] = result
        self.state.trace.append(
            ToolTraceEntry(
                name=name,
                args=args,
                success=bool(result.get("success")),
                duration_ms=int((time.monotonic() - t0) * 1000),
                summary=_short({k: v for k, v in result.items() if k != "data"}),
            )
        )
        return result

    # -------------------------------------------------------------- historial

    async def _tool_consultar_historial(
        self,
        texto: str | None = None,
        rol: str | None = None,
        desde: str | None = None,
        hasta: str | None = None,
        pagina: int | None = 1,
    ) -> dict[str, Any]:
        """Mensajes de ESTE lead. El cuerpo NO lleva lead ni conversación: la API los deriva de
        la credencial del turno (`X-Bot-Turn`), así el modelo no puede leer otro chat."""
        if not getattr(self.gw, "has_turn", False):
            return {"success": False, "error": "El historial no está disponible en este turno"}
        body: dict[str, Any] = {"tenant_id": self.state.tenant_id, "page_size": HISTORY_PAGE_SIZE}
        query = " ".join(str(texto or "").split())[:200]
        if query:
            body["query"] = query
        role = HISTORY_ROLES.get(str(rol or "").strip().lower())
        if role:
            body["role"] = role
        for key, value in (("date_from", desde), ("date_to", hasta)):
            if value and DATE_RE.match(str(value).strip()):
                body[key] = str(value).strip()[:10]
        try:
            page = max(1, int(pagina or 1))
        except (TypeError, ValueError):
            page = 1
        body["page"] = min(page, 100)
        result = await self.gw.search_history(body)
        if not result.get("success"):
            return {"success": False, "error": "No se pudo consultar el historial"}
        data = result.get("data") or {}
        items = [
            {
                "rol": "cliente" if m.get("role") == "user" else "asistente",
                "fecha": str(m.get("created_at") or "")[:16],
                "texto": str(m.get("content") or "")[:HISTORY_ITEM_CHARS],
            }
            for m in data.get("messages") or []
        ]
        return {
            "success": True,
            "data": {
                "mensajes": items,
                "pagina": data.get("page", body["page"]),
                "hay_mas": bool(data.get("has_more")),
                "total": data.get("total", len(items)),
            },
        }

    # ------------------------------------------------------------------ media

    async def _tool_enviar_media(
        self, property_id: str = "", media_type: str = "image"
    ) -> dict[str, Any]:
        """El siguiente tramo de fotos/videos que la inmobiliaria ELIGIÓ para el chat (o la
        portada, si no eligió). La API decide qué archivos salen; aquí se valida y se informa."""
        if media_type not in {"image", "video"}:
            media_type = "image"
        if self.state.is_unavailable(property_id):
            return self._unavailable(property_id)
        prop = self.state.properties_seen.get(property_id)
        if not prop:
            return {
                "success": False,
                "error": "Propiedad no encontrada en este turno; usa ver_propiedad primero",
            }
        video_only = media_type == "video"
        urls = self._sendable_urls(prop, video_only=video_only)
        if not urls:
            what = "videos" if video_only else "fotos"
            return {
                "success": False,
                "error": f"No hay {what} para enviar por este chat: comparte el enlace de la ficha",
            }
        if self.media_per_property == 0 or self.media_left() == 0:
            return {
                "success": False,
                "error": (
                    "Por este chat no se envían más fotos en este momento: comparte el enlace de "
                    "la ficha para que las vea todas."
                ),
            }
        sent = sent_media_count(self.state.media_sent, property_id, video_only=video_only)
        if sent >= len(urls):
            return {
                "success": False,
                "error": (
                    "Ya le enviaste todo lo que la inmobiliaria eligió de esta propiedad: comparte "
                    "el enlace de la ficha para que vea el resto."
                ),
            }
        batch = min(len(urls) - sent, self.media_per_property, self.media_left())
        if not self.queue_media(property_id, urls, media_type):
            return {"success": True, "note": "Ya están en camino en este mismo turno."}
        return {"success": True, "note": self._media_note(prop, len(urls), sent, batch)}

    @staticmethod
    def _sendable_urls(prop: dict[str, Any], *, video_only: bool = False) -> list[str]:
        """Lo enviable que trae la API (solo lo elegido, o la portada): fotos y videos en orden."""
        videos = [u for u in (prop.get("videos") or []) if valid_url(u)]
        if video_only:
            return videos
        return [u for u in (prop.get("images") or []) if valid_url(u)] + videos

    @staticmethod
    def _media_note(prop: dict[str, Any], total: int, sent: int, batch: int) -> str:
        if prop.get("media_selected") is False:
            return (
                "La inmobiliaria no eligió fotos para el chat: sale SOLO la portada con el enlace "
                "a la ficha en el pie. Invítalo a ver todas en la ficha."
            )
        if total - sent > batch:
            return (
                f"Salen {batch} de {total} como álbum (el pie dice cuántas son y le ofrece más: "
                "no lo repitas). Si luego pide más, vuelve a llamar enviar_media."
            )
        return f"Salen como álbum las {batch} que quedan de {total}."

    def media_left(self) -> int:
        """Archivos que aún caben en este turno (`media_per_turn`)."""
        used = sum(len(item.urls) for item in self.state.media_queue)
        return max(0, self.media_per_turn - used)

    def queue_media(self, property_id: str, urls: list[str], media_type: str) -> bool:
        for item in self.state.media_queue:
            if item.property_id == property_id and item.type == media_type:
                return False
        # nunca más de `media_per_property` de una propiedad ni de `media_per_turn` en total.
        # las URLs son orientativas (la API toma la selección de la base, sin repetir).
        urls = urls[: min(self.media_per_property, self.media_left())]
        if not urls:
            return False
        self.state.media_queue.append(MediaItem(property_id, urls, media_type))
        self.state.record_action("media_queued")
        return True

    def auto_queue_album(self, property_id: str) -> bool:
        """El primer tramo de lo elegido de UNA propiedad presentada (su ficha), solo si aún no se
        le envió nada de ella: «más» lo pide el cliente (enviar_media). Respeta los topes."""
        if sent_media_count(self.state.media_sent, property_id):
            return False
        prop = self.state.properties_seen.get(property_id)
        if not prop:
            return False
        urls = self._sendable_urls(prop)
        return bool(urls) and self.queue_media(property_id, urls, "image")
