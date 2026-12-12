"""Rutas simuladas del «Empleado IA»: ficha de UNA propiedad, datos públicos de la
inmobiliaria y pausa de la conversación con nota interna (mismo contrato que la API).

- `get-property`: solo propiedades del tenant del turno; no activa → 409 `PROPERTY_NOT_AVAILABLE`;
  inexistente o ajena → 404 (igual). Devuelve también datos internos (propietario, comisión) A
  PROPÓSITO para comprobar que el servicio de IA los quita antes de dárselos al modelo.
- `get-tenant-info`: lo público de la inmobiliaria (nunca de otra).
- `search-knowledge`: el `rag` del caso como único documento, si comparte alguna palabra
  con la consulta (la API real hace la búsqueda híbrida).
- `pause-conversation`: exige el turno; registra la pausa (motivo y detalle para el equipo) y es
  idempotente (`already_paused`).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from evals.carga import Referencias, normalizar
from evals.esquema import Propiedad
from evals.pasarela_base import LeadSim, error, ok

MOTIVOS_PAUSA = {"bot_detected", "abuse", "jailbreak", "gibberish", "spam"}


@dataclass
class PausaSim:
    lead_id: str
    reason: str
    detail: str


class EmpleadoSimulado:
    refs: Referencias
    tenants: dict[str, Any]
    props: dict[str, tuple[str, Propiedad]]

    def __init__(self) -> None:
        self.pausas: list[PausaSim] = []

    # Los aporta `PasarelaSimulada`.
    def disponible(self, pid: str) -> bool:
        raise NotImplementedError

    def publica(self, pid: str, lead_id: str | None) -> dict[str, Any]:
        raise NotImplementedError

    def _buscar_id(self, tid: str, data: dict[str, Any]) -> str | None:
        pid = str(data.get("property_id") or "")
        if pid:
            par = self.props.get(pid)
            return pid if par and par[0] == tid else None
        codigo = normalizar(str(data.get("property_code") or ""))
        for pid, (t, p) in self.props.items():
            if t == tid and codigo and normalizar(p.codigo) == codigo:
                return pid
        return None

    def _ficha(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        pid = self._buscar_id(tid, data)
        if pid is None:
            return error(404, "NOT_FOUND", "Recurso no encontrado")
        if not self.disponible(pid):
            return error(409, "PROPERTY_NOT_AVAILABLE", "La propiedad ya no está disponible")
        p = self.props[pid][1]
        datos = self.publica(pid, lead.id if lead else None)
        datos.update(
            {
                "description": p.descripcion,
                "status": "active",
                "parking_spots": p.parqueaderos,
                "stratum": p.estrato,
                "amenities": list(p.amenidades),
                "photos_count": p.fotos,
                "videos_count": p.videos,
                "url": f"https://app.eval.test/p/{self.tenants[tid].slug or 'x'}/propiedades/{pid}",
            }
        )
        return ok({"property": datos})

    def _info(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        inmo = self.tenants[tid]
        horario = inmo.horario_equipo
        return ok(
            {
                "name": inmo.nombre,
                "headline": None,
                "description": inmo.descripcion,
                "city": None,
                "address": None,
                "working_hours": (
                    {"start": horario.inicio, "end": horario.fin, "days": horario.dias}
                    if horario
                    else None
                ),
                "timezone": inmo.zona_horaria,
                "contact": {"whatsapp": inmo.whatsapp, "phone": None, "email": None},
                "social": {},
                "catalog_url": inmo.catalogo_url,
                "show_prices": True,
            }
        )

    def _conocimiento(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        texto = self.tenants[tid].rag or ""
        palabras = [w for w in normalizar(str(data.get("query") or "")).split() if len(w) >= 3]
        hay = bool(texto) and any(w in normalizar(texto) for w in palabras)
        fragmentos = [{"document": "documentos.md", "content": texto}] if hay else []
        return ok(
            {"found": len(fragmentos), "context": texto if hay else None, "fragments": fragmentos}
        )

    def _pausar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        reason, detail = str(data.get("reason") or ""), str(data.get("detail") or "").strip()
        if reason not in MOTIVOS_PAUSA or not 3 <= len(detail) <= 500:
            return error(400, "VALIDATION_ERROR", "Datos inválidos")
        ya = any(p.lead_id == lead.id for p in self.pausas)
        if not ya:
            self.pausas.append(PausaSim(lead.id, reason, detail))
        return ok({"paused": True, "already_paused": ya, "conversation_id": lead.conversation_id})
