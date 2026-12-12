"""Herramientas del «Empleado IA» (mixin de ToolRuntime).

- `ver_propiedad`: ficha completa de UNA propiedad activa (`get-property`, solo lectura). La
  ubicación llega como la muestra el portal (aproximada salvo visita confirmada) y el precio puede
  venir nulo si la inmobiliaria lo oculta; nunca trae datos del propietario.
- `info_inmobiliaria`: datos públicos de la inmobiliaria (`get-tenant-info`); se cachea en el turno.
- `pausar_conversacion`: el asistente decide NO contestar (otro bot, abuso, jailbreak repetido,
  mensajes sin sentido). La API pausa al asistente en ESA conversación (la del turno firmado) y
  deja una nota interna para el equipo; el turno termina sin enviar nada al cliente. En el PRIMER
  turno de la conversación la API la rechaza (409) con la instrucción de atenderlo.
- `sin_respuesta`: el asistente decide que ESTE turno no necesita respuesta (un cierre o
  agradecimiento sin pregunta, un mensaje sin nada nuevo). No pausa, no escala ni llama a la API:
  el turno termina sin enviar nada y la API deja la traza «Decidió no responder» con el motivo.
  Si en el turno ya hizo algo que el cliente debe saber (cita, escalación, búsqueda, fotos), no
  vale: la herramienta lo rechaza y el asistente responde.
"""

from __future__ import annotations

import re
from typing import Any

from tools.gateway import GatewayClient
from tools.runtime.common import PROPERTY_NOT_AVAILABLE
from tools.state import RunState

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
PAUSE_REASONS = frozenset({"bot_detected", "abuse", "jailbreak", "gibberish", "spam"})
PAUSE_DETAIL_MAX = 500
PAUSED_NOTE = (
    "Conversación en pausa: un asesor la revisará. NO le respondas nada al cliente en este turno "
    "(ni despedida ni aviso); termina aquí."
)
PAUSE_FAILED = (
    "No se pudo pausar la conversación. Sigue atendiendo con normalidad y con amabilidad, sin "
    "mencionarlo."
)
NO_REPLY_REASON_MAX = 300
NO_REPLY_NOTE = (
    "Listo: en este turno no le escribes nada al cliente (ni despedida ni emoji); termina aquí."
)
# Herramientas que pueden ir en el mismo turno que `sin_respuesta` (no cambian nada que el cliente
# deba saber). Tras cualquier otra (cita, escalación, búsqueda, fotos…) hay que contestarle.
NO_REPLY_COMPATIBLE = frozenset({"sin_respuesta", "consultar_historial", "actualizar_lead"})
NO_REPLY_AFTER_ACTION = (
    "En este turno ya hiciste algo que el cliente debe saber: no uses sin_respuesta, contéstale."
)
NO_REPLY_QUESTION = (
    "El cliente pregunta o pide algo en lo pendiente: no uses sin_respuesta, contéstale."
)
NO_PRICE_NOTE = "La inmobiliaria no publica el precio: no lo des; ofrece que un asesor lo confirme."
# «el 305» o «Reserva del Molino» ya se buscan por número y nombre en la API.
MATCHES_NOTE = (
    "Hay varias con ese número o nombre: responde lo que preguntó con estos datos (o pregúntale "
    "cuál le interesa) y, para la ficha completa, ver_propiedad(property_id=…)."
)
CODE_NOT_FOUND_NOTE = (
    "No hay ninguna activa con ese número o nombre. Antes de decir que no existe, prueba "
    "buscar_propiedades(texto=…) una vez; si tampoco aparece, ofrece lo que sí hay (sin decir "
    "«no tengo registro»)."
)

# (dueño: «que no se le olvide responder»): sin_respuesta NUNCA ante una pregunta o un pedido,
# lo decida como lo decida el modelo. Signos de pregunta o una línea que abre con una palabra
# interrogativa, o un verbo de pedido en cualquier parte (sin tildes también: escribe rápido).
_ASKS_RE = re.compile(
    r"[?¿]"
    r"|(^|\n)\s*(qu[eé]|cu[aá]l(es)?|cu[aá]ndo|d[oó]nde|c[oó]mo|por ?qu[eé]|tiene[ns]?|hay)\b"
    r"|\b(cu[aá]nt[oa]s?|puedo|puedes|pueden|podemos|podr[ií]a[ns]?|es posible|se puede|"
    r"quiero|quisiera|necesito|busco|me interesa|env[ií]a(s|me|nos)?|m[aá]nda(s|me|nos)?|"
    r"reg[aá]la(s|me|nos)?|p[aá]sa(me|nos)|dime|ag[eé]nda(me|nos|r)?|info|informaci[oó]n|"
    r"precio)\b",
    re.I,
)


def asks_something(text: str) -> bool:
    """¿Lo pendiente del cliente pregunta o pide algo? (entonces se responde siempre)."""
    return bool(_ASKS_RE.search(text or ""))


# Campos de la ficha que ve el modelo (sin URLs de media: solo conteos, para ahorrar tokens).
DETAIL_FIELDS = (
    "id",
    "property_code",
    "title",
    "description",
    "property_type",
    "operation_type",
    "status",
    "price",
    "rent_price",
    "admin_fee",
    "currency",
    "city",
    "zone",
    "location_label",
    "address",
    "location_precision",
    "bedrooms",
    "bathrooms",
    "parking_spots",
    "storage_rooms",
    "total_area",
    "built_area",
    "year_built",
    "stratum",
    "amenities",
    "url",
)
DESCRIPTION_MAX = 1500


def _clean_text(value: object, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def property_detail_view(p: dict[str, Any]) -> dict[str, Any]:
    """Ficha que ve el modelo: campos públicos, descripción acotada y conteos de fotos/videos."""
    view = {k: p.get(k) for k in DETAIL_FIELDS if p.get(k) not in (None, "", [])}
    if "description" in view:
        view["description"] = _clean_text(view["description"], DESCRIPTION_MAX)
    view["location_precision"] = p.get("location_precision") or "approximate"
    view["photos_count"] = int(p.get("photos_count") or len(p.get("images") or []))
    view["videos_count"] = int(p.get("videos_count") or len(p.get("videos") or []))
    if p.get("price") is None and p.get("rent_price") is None:
        view["price_hidden"] = True
        view["note"] = NO_PRICE_NOTE
    return view


def public_info_view(d: dict[str, Any]) -> dict[str, Any]:
    """Datos públicos de la inmobiliaria con claves que NO filtra `redact_for_model`: el contacto
    de la inmobiliaria es público; `phone`/`email`/`whatsapp` se reservan para personas."""
    contact = d.get("contact") or {}
    social = d.get("social") or {}
    view: dict[str, Any] = {
        "nombre": d.get("name"),
        "lema": d.get("headline"),
        "quienes_somos": _clean_text(d.get("description"), 2000) or None,
        "ciudad": d.get("city"),
        "direccion_oficina": d.get("address"),
        "horario_equipo": d.get("working_hours"),
        "zona_horaria": d.get("timezone"),
        "whatsapp_publico": contact.get("whatsapp"),
        "telefono_publico": contact.get("phone"),
        "correo_publico": contact.get("email"),
        "instagram": social.get("instagram"),
        "facebook": social.get("facebook"),
        "sitio_web": social.get("website"),
        "catalogo": d.get("catalog_url"),
        "muestra_precios": d.get("show_prices"),
    }
    return {k: v for k, v in view.items() if v not in (None, "", {}, [])}


def no_reply_conflicts(state: RunState) -> bool:
    """En el turno hubo otra herramienta que obliga a contestar (también en la misma ronda
    que `sin_respuesta`, aunque llegara después de ella)."""
    return any(t.name not in NO_REPLY_COMPATIBLE for t in state.trace)


class EmployeeTools:
    """ver_propiedad, info_inmobiliaria, pausar_conversacion y sin_respuesta."""

    gw: GatewayClient
    state: RunState

    # Lo aporta `AppointmentTools` en `ToolRuntime`.
    def _unavailable(self, property_id: str) -> dict[str, Any]:
        raise NotImplementedError

    async def _tool_ver_propiedad(
        self, property_id: str | None = None, codigo: str | None = None
    ) -> dict[str, Any]:
        pid = str(property_id or "").strip()
        code = _clean_text(codigo, 40)
        if pid and not UUID_RE.match(pid):
            # El modelo a veces pasa la referencia en `property_id`.
            pid, code = "", code or _clean_text(pid, 40)
        if not pid and not code:
            return {"success": False, "error": "Indica el id o la referencia de la propiedad"}
        if pid and self.state.is_unavailable(pid):
            return self._unavailable(pid)
        body: dict[str, Any] = {"tenant_id": self.state.tenant_id}
        if pid:
            body["property_id"] = pid
        else:
            body["property_code"] = code
        result = await self.gw.get_property(body)
        if result.get("error_code") == PROPERTY_NOT_AVAILABLE:
            if pid:
                return self._unavailable(pid)
            return {**result, "property_available": False}
        if not result.get("success"):
            if not pid and result.get("status_code") == 404:
                result["note"] = CODE_NOT_FOUND_NOTE
            return result
        matches = (result.get("data") or {}).get("matches")
        if isinstance(matches, list) and matches:
            # varias activas con ese número o nombre («Reserva del Molino»).
            return {"success": True, "data": {"matches": matches, "note": MATCHES_NOTE}}
        prop = (result.get("data") or {}).get("property") or {}
        if not prop.get("id"):
            return {"success": False, "error": "No se encontró esa propiedad", "status_code": 404}
        # Registrada como vista en este turno: álbum, enviar_media y citas funcionan con ella.
        self.state.properties_seen[prop["id"]] = prop
        self.state.unavailable_property_ids.discard(prop["id"])
        if prop["id"] not in self.state.detailed_ids:
            self.state.detailed_ids.append(prop["id"])
        return {"success": True, "data": {"property": property_detail_view(prop)}}

    async def _tool_info_inmobiliaria(self) -> dict[str, Any]:
        result = await self.gw.get_tenant_info(self.state.tenant_id)
        if not result.get("success"):
            return result
        return {"success": True, "data": public_info_view(result.get("data") or {})}

    async def _tool_pausar_conversacion(
        self, motivo: str = "", detalle: str = ""
    ) -> dict[str, Any]:
        reason = str(motivo or "").strip().lower()
        if reason not in PAUSE_REASONS:
            return {
                "success": False,
                "error": f"motivo debe ser uno de: {', '.join(sorted(PAUSE_REASONS))}",
            }
        detail = _clean_text(detalle, PAUSE_DETAIL_MAX)
        if len(detail) < 3:
            return {"success": False, "error": "Explica en detalle (para el equipo) por qué pausas"}
        if not getattr(self.gw, "has_turn", False):
            # Sin credencial del turno la API no sabe qué conversación pausar: no se calla en falso.
            return {"success": False, "error": PAUSE_FAILED}
        result = await self.gw.pause_conversation(
            {"tenant_id": self.state.tenant_id, "reason": reason, "detail": detail}
        )
        if not result.get("success"):
            # 409 = la API se negó (primer turno: es un cliente real) y trae la instrucción.
            if result.get("status_code") == 409 and result.get("error"):
                return {"success": False, "error": str(result["error"])[:500]}
            return {"success": False, "error": PAUSE_FAILED}
        self.state.agent_paused = {"reason": reason, "detail": detail}
        self.state.record_action("conversation_paused")
        return {"success": True, "note": PAUSED_NOTE}

    async def _tool_sin_respuesta(self, motivo: str = "") -> dict[str, Any]:
        """Este turno no necesita respuesta. Solo marca el estado (sin llamar a la API)."""
        reason = _clean_text(motivo, NO_REPLY_REASON_MAX)
        if len(reason) < 3:
            return {
                "success": False,
                "error": "Explica en motivo (para el equipo) por qué no respondes",
            }
        if no_reply_conflicts(self.state):
            return {"success": False, "error": NO_REPLY_AFTER_ACTION}
        if asks_something(self.state.inbound_text):
            return {"success": False, "error": NO_REPLY_QUESTION}
        self.state.no_reply = {"reason": reason}
        self.state.record_action("no_reply")
        return {"success": True, "note": NO_REPLY_NOTE}
