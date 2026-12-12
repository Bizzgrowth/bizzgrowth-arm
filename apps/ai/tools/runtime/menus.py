"""`ofrecer_opciones`: el modelo pide un menú de opciones para su respuesta.

Solo acciones que el asistente de verdad puede hacer: los casos fijos traen las opciones de la
inmobiliaria (la API pone sus textos); los dinámicos se arman con datos REALES del turno — los
cupos que devolvió `consultar_disponibilidad` (nunca horas inventadas) y los inmuebles que el texto
listó. Lo que no aplica a la ficha presentada (sin video, sin más fotos por enviar) se omite.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from app.menus_schemas import (
    PROPERTY_PREFIX,
    SLOT_PREFIX,
    TOOL_CASES,
    MenusIn,
    QuickRepliesOut,
    QuickReplyOptionOut,
)
from tools.state import RunState, sent_media_count, valid_url

_DAYS = ("Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom")
_MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def slot_title(start: str) -> str:
    """«Mar 9 dic, 10:00 am» (≤ 20: cabe en un botón); la hora es la local del cupo."""
    try:
        d = dt.datetime.fromisoformat(start.replace("Z", "+00:00"))
    except ValueError:
        return start[:20]
    hour = d.hour % 12 or 12
    ampm = "am" if d.hour < 12 else "pm"
    return f"{_DAYS[d.weekday()]} {d.day} {_MONTHS[d.month - 1]}, {hour}:{d.minute:02d} {ampm}"


class MenuTools:
    """Mixin de `ToolRuntime` con la herramienta de menús."""

    state: RunState

    async def _tool_ofrecer_opciones(
        self, caso: str = "", horarios: list[str] | None = None
    ) -> dict[str, Any]:
        menus: MenusIn | None = self.state.menus
        case = TOOL_CASES.get(str(caso or "").strip().lower())
        if menus is None or not menus.enabled:
            return {"success": False, "error": "Los menús de opciones están apagados"}
        if case is None:
            return {"success": False, "error": f"Caso desconocido: usa {', '.join(TOOL_CASES)}"}
        if not menus.case_on(case):
            return {"success": False, "error": "Ese menú está apagado: responde solo con texto"}
        request: dict[str, Any] = {"menu": case}
        if case == "offer_slots":
            chosen = [s for s in (horarios or []) if isinstance(s, str)]
            real = [s.strip() for s in chosen if s.strip() in self.state.offered_slots]
            real = list(dict.fromkeys(real))[: menus.cases.offer_slots.max_options]
            if len(real) < 2:
                return {
                    "success": False,
                    "error": (
                        "Pasa en `horarios` al menos 2 `start` EXACTOS de consultar_disponibilidad "
                        "de este turno (no inventes horas)"
                    ),
                }
            request["slots"] = real
        self.state.quick_replies = request
        self.state.record_action("menu_offered")
        return {
            "success": True,
            # «no enumeres las opciones» dejaba respuestas vacías detrás del menú.
            # lo que escribiste junto a esta llamada YA es tu respuesta (no lo repitas).
            "note": (
                "El menú sale DESPUÉS de tu respuesta y solo la complementa. Lo que ya escribiste "
                "junto a esta llamada se envía: no lo repitas. Si aún no diste la respuesta "
                "completa (el dato pedido o el listado numerado con sus datos), escríbela; lo que "
                "el menú repita lo quita el sistema."
            ),
        }


def _omit_for(prop: dict[str, Any] | None, state: RunState) -> list[str]:
    """Acciones que no aplican a la ficha presentada (sin video, sin más fotos por enviar)."""
    if not prop:
        return []
    pid = str(prop.get("id") or "")
    out: list[str] = []
    videos = [u for u in (prop.get("videos") or []) if valid_url(u)]
    images = [u for u in (prop.get("images") or []) if valid_url(u)]
    if not videos:
        out.append("see_video")
    queued = sum(len(m.urls) for m in state.media_queue if m.property_id == pid)
    if len(images) + len(videos) <= sent_media_count(state.media_sent, pid) + queued:
        out.append("more_photos")
    return out


def quick_replies_out(state: RunState, shown: list[str]) -> QuickRepliesOut | None:
    """El menú final del turno (o None si no aplica) con datos reales del turno."""
    req = state.quick_replies
    menus: MenusIn | None = state.menus
    if not req or menus is None:
        return None
    case = req["menu"]
    if case == "offer_slots":
        options = [
            QuickReplyOptionOut(
                id=f"{SLOT_PREFIX}{s}", title=slot_title(s), description=state.offered_slots.get(s)
            )
            for s in req.get("slots", [])
        ]
        return QuickRepliesOut(menu=case, options=options) if len(options) >= 2 else None
    if case == "after_listing":
        listed = [pid for pid in shown if pid in state.properties_seen]
        listed = listed[: menus.cases.after_listing.max_options]
        if len(listed) < 2:
            return None
        options = [
            QuickReplyOptionOut(
                id=f"{PROPERTY_PREFIX}{pid}",
                title=str(state.properties_seen[pid].get("title") or f"Inmueble {i + 1}")[:60],
                description=_property_line(state.properties_seen[pid]),
            )
            for i, pid in enumerate(listed)
        ]
        return QuickRepliesOut(menu=case, options=options)
    if case == "after_property":
        pid = (
            shown[0]
            if len(shown) == 1
            else (state.detailed_ids[-1] if state.detailed_ids else None)
        )
        prop = state.properties_seen.get(pid) if pid else None
        return QuickRepliesOut(menu=case, omit=_omit_for(prop, state))
    return QuickRepliesOut(menu=case)


def _property_line(prop: dict[str, Any]) -> str | None:
    """Descripción corta de la fila (zona · habitaciones · área)."""
    parts = [
        str(prop.get("zone") or prop.get("city") or "").strip(),
        f"{prop['bedrooms']} hab" if prop.get("bedrooms") else "",
        f"{prop['total_area']} m²" if prop.get("total_area") else "",
    ]
    line = " · ".join(p for p in parts if p)
    return line[:72] or None
