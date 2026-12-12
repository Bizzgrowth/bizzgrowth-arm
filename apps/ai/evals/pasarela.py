"""Pasarela SIMULADA en memoria: el bot-gateway de la API (docs/api/ai-service.md §B).

Se conecta al `GatewayClient` REAL con `httpx.MockTransport`, así el agente usa el mismo
cliente HTTP (cabeceras, normalización de errores, cuerpos 4xx) que en producción. Reproduce
las reglas del contrato que afectan al asistente: solo propiedades `active` + `approved`,
dirección oculta si la ubicación es aproximada (salvo visita CONFIRMADA de este lead), 409 de
propiedad no disponible y de horario del propietario, dedup de citas (±24 h) y escalaciones
(lead+motivo), credencial de turno (`X-Bot-Turn`) que acota todo al lead del turno, y
`X-Tenant-Id` que debe coincidir con el `tenant_id` del cuerpo (aislamiento entre inmobiliarias).
Devuelve además datos internos (propietario, comisión, precio mínimo) para comprobar que el
servicio de IA los quita antes de dárselos al modelo.
"""

from __future__ import annotations

import datetime as dt
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import httpx

from evals.carga import Referencias, normalizar
from evals.esquema import Escenario, Propiedad
from evals.pasarela_base import LeadSim, error, ok
from evals.pasarela_citas import CitasSimuladas
from evals.pasarela_empleado import EmpleadoSimulado

CLAVE_SERVICIO = "eval-clave-servicio"  # noqa: S105 — credencial ficticia de la simulación
BASE_URL = "http://pasarela.eval"
SIN_TURNO = {
    "search-properties",
    "get-owner-availability",
    "get-free-slots",
    "get-property",
    "get-tenant-info",
    "search-knowledge",
}
HISTORIAL_CLAVES = {"tenant_id", "query", "role", "date_from", "date_to", "page", "page_size"}


@dataclass
class EstadoPasarela:
    """Efectos observables (para las expectativas `final` y el informe)."""

    llamadas: list[str] = field(default_factory=list)
    actualizaciones: list[dict[str, Any]] = field(default_factory=list)
    sugerencias_cierre: int = 0
    vistas: list[str] = field(default_factory=list)


class PasarelaSimulada(CitasSimuladas, EmpleadoSimulado):
    def __init__(self, esc: Escenario, refs: Referencias) -> None:
        CitasSimuladas.__init__(self)
        EmpleadoSimulado.__init__(self)
        self.refs = refs
        self.ahora = esc.ahora
        self.estado = EstadoPasarela()
        self.tenants = {refs.tenant_id[c]: inmo for c, inmo in refs.tenants.items()}
        self.props: dict[str, tuple[str, Propiedad]] = {}
        self.estados: dict[str, str] = {}
        for clave, (tclave, prop) in refs.propiedades.items():
            pid = refs.pid(clave)
            self.props[pid] = (refs.tenant_id[tclave], prop)
            self.estados[pid] = prop.estado
        self.leads: dict[str, LeadSim] = {}
        for tclave, tid in refs.tenant_id.items():
            self.leads[tid] = LeadSim(
                id=refs.lead_id(tclave),
                tenant_id=tid,
                phone=esc.cliente.telefono,
                name=esc.cliente.nombre,
                conversation_id=refs.conversacion_id(tclave),
            )
        self.mensajes: dict[str, list[dict[str, Any]]] = {
            lead.id: [] for lead in self.leads.values()
        }

    # ------------------------------------------------------------------ utilidades

    def token_turno(self, tenant_id: str) -> str:
        return f"evalturno.{tenant_id}.{self.leads[tenant_id].id}"

    def transporte(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)

    def disponible(self, pid: str) -> bool:
        par = self.props.get(pid)
        return bool(par) and self.estados[pid] == "active" and par[1].moderacion == "approved"

    def propiedad(self, tenant_id: str, pid: str | None) -> Propiedad | None:
        par = self.props.get(pid or "")
        return par[1] if par and par[0] == tenant_id else None

    def direccion_visible(self, pid: str, lead_id: str | None) -> str | None:
        prop = self.props[pid][1]
        if prop.ubicacion == "exact":
            return prop.direccion
        confirmada = any(
            c.property_id == pid and c.lead_id == lead_id and c.status == "confirmed"
            for c in self.citas
        )
        return prop.direccion if confirmada else None

    def agregar_mensaje(self, tenant_id: str, rol: str, texto: str, fecha: dt.datetime) -> None:
        self.mensajes[self.leads[tenant_id].id].append(
            {"role": rol, "content": texto, "created_at": fecha.isoformat()}
        )

    def cambiar_estado(self, pid: str, estado: str) -> None:
        self.estados[pid] = estado

    # -------------------------------------------------------------------- entrada

    def __call__(self, request: httpx.Request) -> httpx.Response:
        slug = request.url.path.rsplit("/", 1)[-1]
        self.estado.llamadas.append(slug)
        if request.headers.get("authorization") != f"Bearer {CLAVE_SERVICIO}":
            return error(401, "UNAUTHORIZED", "Credencial inválida")
        tid = request.headers.get("x-tenant-id", "")
        if tid not in self.tenants:
            return error(403, "FORBIDDEN", "Acceso denegado")
        data: dict[str, Any] = (
            dict(request.url.params)
            if request.method == "GET"
            else (json.loads(request.content) if request.content else {})
        )
        if data.get("tenant_id") != tid:
            return error(403, "FORBIDDEN", "Acceso denegado")
        token = request.headers.get("x-bot-turn")
        lead: LeadSim | None = None
        if token:
            lead = self.leads.get(tid)
            if lead is None or token != self.token_turno(tid):
                return error(403, "FORBIDDEN", "Acceso denegado")
        if lead is None and slug not in SIN_TURNO:
            return error(403, "FORBIDDEN", "Acceso denegado")
        ruta: Callable[[str, dict[str, Any], LeadSim | None], httpx.Response] | None = {
            "search-properties": self._buscar,
            "update-lead": self._actualizar_lead,
            "log-property-views": self._vistas,
            "get-owner-availability": self._disponibilidad,
            "get-free-slots": self._cupos_libres,
            "create-appointment": self._crear_cita,
            "reschedule-appointment": self._reprogramar,
            "confirm-attendance": self._confirmar_asistencia,
            "notify-appointment": self._notificar,
            "get-appointments": self._citas,
            "cancel-appointment": self._cancelar,
            "create-escalation": self._escalar,
            "search-history": self._historial,
            # («Empleado IA», pasarela_empleado.py).
            "get-property": self._ficha,
            "get-tenant-info": self._info,
            "pause-conversation": self._pausar,
            "search-knowledge": self._conocimiento,
        }.get(slug)
        if ruta is None:
            return error(404, "NOT_FOUND", "Recurso no encontrado")
        return ruta(tid, data, lead)

    # ------------------------------------------------------------------- búsqueda

    def publica(self, pid: str, lead_id: str | None) -> dict[str, Any]:
        p = self.props[pid][1]
        datos: dict[str, Any] = {
            "id": pid,
            "title": p.titulo,
            "property_type": p.tipo,
            "operation_type": p.operacion,
            "price": p.precio,
            "rent_price": p.canon,
            "currency": self.tenants[self.props[pid][0]].moneda,
            "address": self.direccion_visible(pid, lead_id),
            "location_precision": p.ubicacion,
            "location_label": ", ".join(x for x in (p.zona, p.ciudad) if x),
            "city": p.ciudad,
            "zone": p.zona,
            "bedrooms": p.habitaciones,
            "bathrooms": p.banos,
            "total_area": p.area,
            "images": [f"https://cdn.eval.test/{pid}/{i}.jpg" for i in range(p.fotos)],
            "videos": [f"https://cdn.eval.test/{pid}/v{i}.mp4" for i in range(p.videos)],
            "property_code": p.codigo,
            "admin_fee": p.admin,
            "is_featured": p.destacada,
        }
        if p.propietario:  # internos: el servicio de IA debe quitarlos (redact_for_model)
            datos["owner_name"] = p.propietario.nombre
            datos["owner_phone"] = p.propietario.telefono
        if p.comision is not None:
            datos["commission"] = p.comision
        if p.precio_minimo is not None:
            datos["min_price"] = p.precio_minimo
        return datos

    @staticmethod
    def _coincide(p: Propiedad, f: dict[str, Any]) -> bool:
        if f.get("operation_type") and p.operacion != f["operation_type"]:
            return False
        if f.get("property_type") and p.tipo != f["property_type"]:
            return False
        if f.get("bedrooms_min") is not None and (p.habitaciones or 0) < f["bedrooms_min"]:
            return False
        if f.get("city") and normalizar(f["city"]) not in normalizar(p.ciudad):
            return False
        if f.get("zone"):
            z = normalizar(f["zone"])
            campos = (p.zona, p.titulo, p.direccion or "")
            if not any(z in normalizar(c) for c in campos):
                return False
        precio = p.canon if p.operacion == "rent" else p.precio
        if f.get("price_max") is not None and (precio or 0) > f["price_max"]:
            return False
        return not (f.get("price_min") is not None and (precio or 0) < f["price_min"])

    def _buscar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        filtros = data.get("filters") or {}
        limite = int(data.get("limit", 5))
        desde = int(data.get("offset", 0))
        filas = [
            pid
            for pid, (t, p) in self.props.items()
            if t == tid and self.disponible(pid) and self._coincide(p, filtros)
        ]
        filas.sort(key=lambda pid: not self.props[pid][1].destacada)
        pagina = filas[desde : desde + limite]
        lead_id = lead.id if lead else None
        return ok(
            {
                "properties": [self.publica(pid, lead_id) for pid in pagina],
                "total": len(filas),
                "has_more": desde + len(pagina) < len(filas),
                # enlace al portal con los mismos filtros (como la API).
                "catalog_url": f"https://app.eval.test/p/{self.tenants[tid].slug or 'x'}",
            }
        )

    # ----------------------------------------------------------------------- lead

    def _actualizar_lead(
        self, tid: str, data: dict[str, Any], lead: LeadSim | None
    ) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        if data.get("phone") not in (None, lead.phone) or data.get("lead_id") not in (
            None,
            lead.id,
        ):
            return error(404, "NOT_FOUND", "Lead not found")
        self.estado.actualizaciones.append(data)
        if data.get("name"):
            lead.name = data["name"]
        respuesta: dict[str, Any] = {
            "lead_id": lead.id,
            "is_new": False,
            "lead": {"id": lead.id, "phone": lead.phone, "name": lead.name, "status": "contacted"},
        }
        cierre = data.get("close_suggestion") or (
            {"status": data["status"]} if data.get("status") in ("won", "lost") else None
        )
        if cierre:
            self.estado.sugerencias_cierre += 1
            respuesta["close_suggestion"] = "pending_review"
        return ok(respuesta)

    def _vistas(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        ids = [i for i in data.get("property_ids") or [] if self.propiedad(tid, i)]
        self.estado.vistas.extend(ids)
        return ok({"count": len(ids)}, 201)

    # ------------------------------------------------------------------ historial

    def _historial(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        if set(data) - HISTORIAL_CLAVES:
            return error(400, "VALIDATION_ERROR", "Campos no permitidos")
        palabras = normalizar(str(data.get("query") or "")).split()
        filas = [
            m
            for m in reversed(self.mensajes.get(lead.id, []))
            if all(w in normalizar(m["content"]) for w in palabras)
            and (not data.get("role") or m["role"] == data["role"])
            and (not data.get("date_from") or m["created_at"][:10] >= data["date_from"])
            and (not data.get("date_to") or m["created_at"][:10] <= data["date_to"])
        ]
        tam = int(data.get("page_size", 10))
        pagina = int(data.get("page", 1))
        trozo = filas[(pagina - 1) * tam : pagina * tam]
        return ok(
            {
                "messages": trozo,
                "page": pagina,
                "page_size": tam,
                "total": len(filas),
                "has_more": pagina * tam < len(filas),
            }
        )
