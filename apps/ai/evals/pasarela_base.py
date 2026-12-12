"""Piezas comunes de la pasarela simulada: respuestas HTTP y registros en memoria."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

ACTIVAS = {"scheduled", "confirmed", "pending_approval"}
DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"]


def ok(data: Any, status: int = 200, **extra: Any) -> httpx.Response:
    return httpx.Response(status, json={"success": True, "data": data, **extra})


def error(status: int, code: str, message: str) -> httpx.Response:
    return httpx.Response(
        status, json={"success": False, "error": {"code": code, "message": message}}
    )


@dataclass
class LeadSim:
    id: str
    tenant_id: str
    phone: str | None
    name: str | None
    conversation_id: str


@dataclass
class CitaSim:
    id: str
    tenant_id: str
    lead_id: str
    property_id: str | None
    scheduled_at: str
    status: str
    notes: str | None = None
    duration_minutes: int = 60
    creada_en_turno: bool = True
    # reprogramaciones y respuesta SÍ/NO al recordatorio de 24 h.
    rescheduled_count: int = 0
    client_confirmation: str = "not_requested"
    # Cita de OTRO cliente (ocupa el cupo; no es del lead del escenario ni cuenta en `final`).
    otro_cliente: bool = False


@dataclass
class EscalacionSim:
    id: str
    ticket: str
    lead_id: str | None
    reason: str
    priority: str
    detail: str | None
    status: str = "open"
    historial: int = 0
