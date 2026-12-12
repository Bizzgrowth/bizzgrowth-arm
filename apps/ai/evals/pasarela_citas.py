"""Citas, disponibilidad del propietario y escalaciones de la pasarela simulada (§B.5–B.10).

cupos libres (`get-free-slots`), validación del cupo al agendar (409 `SLOT_TAKEN` /
`SLOT_UNAVAILABLE` con `alternatives`), `reschedule-appointment` (máximo 2 cambios; al pasarlo
409 `RESCHEDULE_LIMIT` + escalación) y `confirm-attendance` (SÍ/NO; el NO cancela la cita
solo con `decline_cancels`, apagado por defecto: si no, sigue agendada y se avisa al asesor).
"""

from __future__ import annotations

import datetime as dt
from typing import Any

import httpx

from evals.carga import Referencias, uid
from evals.esquema import Inmobiliaria, Propiedad
from evals.pasarela_base import ACTIVAS, DIAS, CitaSim, EscalacionSim, LeadSim, error, ok
from evals.pasarela_cupos import Agenda

MAX_REPROGRAMACIONES = 2
SLOT_TAKEN_MSG = "Ese horario acaba de ocuparse: ofrece las alternativas."
SLOT_UNAVAILABLE_MSG = "Ese horario no está disponible para visitas."

NO_DISPONIBLE = (
    "La propiedad ya no está disponible (vendida, arrendada o retirada). No la ofrezcas, no "
    "envíes sus fotos ni agendes visitas."
)


def franjas_api(prop: Propiedad) -> list[dict[str, Any]]:
    if not prop.propietario:
        return []
    return [
        {"day": DIAS[f.dia], "day_of_week": f.dia, "start": f.inicio, "end": f.fin}
        for f in prop.propietario.franjas
    ]


class CitasSimuladas:
    """Mixin de `PasarelaSimulada` con el estado de citas y escalaciones."""

    refs: Referencias
    ahora: dt.datetime
    props: dict[str, tuple[str, Propiedad]]
    tenants: dict[str, Inmobiliaria]

    def __init__(self) -> None:
        self.citas: list[CitaSim] = []
        self.escalaciones: list[EscalacionSim] = []
        self.notificaciones: list[str] = []
        self.cancelaciones: list[str] = []
        self.reprogramaciones: list[str] = []
        self.confirmaciones: list[str] = []
        self.declinadas: list[str] = []
        # «Cancelar la visita si responde NO» del nodo Recordatorios (apagado por defecto).
        self.cancelar_con_no = False

    # Las aporta PasarelaSimulada.
    def disponible(self, pid: str) -> bool:
        raise NotImplementedError

    def propiedad(self, tenant_id: str, pid: str | None) -> Propiedad | None:
        raise NotImplementedError

    def direccion_visible(self, pid: str, lead_id: str | None) -> str | None:
        raise NotImplementedError

    # ----------------------------------------------------------------- utilidades

    def agregar_cita(self, cita: CitaSim) -> None:
        self.citas.append(cita)

    def citas_activas(self, lead_id: str) -> list[CitaSim]:
        return sorted(
            (c for c in self.citas if c.lead_id == lead_id and c.status in ACTIVAS),
            key=lambda c: c.scheduled_at,
        )

    def agenda(self, tid: str, pid: str) -> Agenda:
        """Cupos de la propiedad: chocan las citas activas de la inmobiliaria (un asesor)."""
        return Agenda(
            prop=self.props[pid][1],
            pid=pid,
            equipo=self.tenants[tid].horario_equipo,
            citas=[c for c in self.citas if c.tenant_id == tid],
            ahora=self.ahora,
        )

    def ocupar_cupo(self, tid: str, pid: str, cuando: dt.datetime) -> None:
        """Otro cliente toma el cupo (carrera de dos clientes por la misma hora)."""
        self.citas.append(
            CitaSim(
                id=uid(self.refs.escenario.id, "cita-otro", str(len(self.citas))),
                tenant_id=tid,
                lead_id=uid(self.refs.escenario.id, "otro-cliente"),
                property_id=pid,
                scheduled_at=cuando.isoformat(),
                status="scheduled",
                creada_en_turno=False,
                otro_cliente=True,
            )
        )

    def _cupo_invalido(
        self, tid: str, pid: str | None, cuando: dt.datetime, ignorar: str | None = None
    ) -> httpx.Response | None:
        if not pid:
            return None
        agenda = self.agenda(tid, pid)
        motivo = agenda.motivo(cuando, ignorar)
        if motivo is None:
            return None
        prop = self.props[pid][1]
        cuerpo: dict[str, Any] = {
            "success": False,
            "reason": motivo,
            "error": {
                "code": "SLOT_TAKEN" if motivo == "slot_taken" else "SLOT_UNAVAILABLE",
                "message": SLOT_TAKEN_MSG if motivo == "slot_taken" else SLOT_UNAVAILABLE_MSG,
            },
            "alternatives": agenda.alternativas(cuando),
        }
        if prop.propietario and prop.propietario.franjas:
            cuerpo["requires_approval"] = prop.propietario.requiere_aprobacion
            cuerpo["available_slots"] = franjas_api(prop)
        return httpx.Response(409, json=cuerpo)

    def confirmar_cita(self, pid: str) -> bool:
        for cita in reversed(self.citas):
            if cita.property_id == pid and cita.status in ACTIVAS and not cita.otro_cliente:
                cita.status = "confirmed"
                return True
        return False

    def _no_disponible(self) -> httpx.Response:
        return error(409, "PROPERTY_NOT_AVAILABLE", NO_DISPONIBLE)

    def cita_publica(self, c: CitaSim, lead: LeadSim) -> dict[str, Any]:
        prop = self.props[c.property_id][1] if c.property_id in self.props else None
        return {
            "id": c.id,
            "scheduled_at": c.scheduled_at,
            "duration_minutes": c.duration_minutes,
            "status": c.status,
            "notes": c.notes,
            "lead": {"id": lead.id, "name": lead.name, "phone": lead.phone},
            "property": (
                {
                    "id": c.property_id,
                    "title": prop.titulo,
                    "address": self.direccion_visible(c.property_id or "", lead.id),
                    "location_label": ", ".join(x for x in (prop.zona, prop.ciudad) if x),
                    "available": self.disponible(c.property_id or ""),
                }
                if prop
                else None
            ),
            # El asesor viene con teléfono: el servicio de IA debe quitarlo antes del modelo.
            "advisor": {
                "id": uid("asesor"),
                "full_name": "Asesora Laura",
                "phone": "+573009998877",
            },
        }

    # ------------------------------------------------------------- disponibilidad

    def _disponibilidad(
        self, tid: str, data: dict[str, Any], lead: LeadSim | None
    ) -> httpx.Response:
        prop = self.propiedad(tid, data.get("property_id"))
        if prop is None:
            return error(404, "NOT_FOUND", "Property not found")
        if not self.disponible(data["property_id"]):
            return self._no_disponible()
        dueno = prop.propietario
        if not dueno or not dueno.requiere_aprobacion:
            return ok({"requires_approval": False})
        return ok(
            {"requires_approval": True, "owner_name": dueno.nombre, "slots": franjas_api(prop)}
        )

    # ----------------------------------------------------------------------- citas

    def _crear_cita(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        if lead is None or data.get("lead_id") != lead.id:
            return error(404, "NOT_FOUND", "Lead not found")
        pid = data.get("property_id")
        prop = self.propiedad(tid, pid) if pid else None
        if pid and prop is None:
            return error(404, "NOT_FOUND", "Property not found")
        if pid and not self.disponible(pid):
            return self._no_disponible()
        try:
            cuando = dt.datetime.fromisoformat(str(data.get("scheduled_at")))
        except ValueError:
            return error(400, "VALIDATION_ERROR", "scheduled_at inválido")
        if cuando.tzinfo is None or cuando <= self.ahora:
            return error(400, "VALIDATION_ERROR", "La fecha de la cita debe ser futura")
        for c in self.citas:
            if c.lead_id == lead.id and c.property_id == pid and c.status != "cancelled":
                delta = abs(dt.datetime.fromisoformat(c.scheduled_at) - cuando)
                if delta <= dt.timedelta(hours=24):
                    return ok(
                        {
                            "appointment_id": c.id,
                            "appointment": self.cita_publica(c, lead),
                            "deduplicated": True,
                            "note": "Ya existe una cita para esta propiedad en ese rango",
                        }
                    )
        pendiente = bool(prop and prop.propietario and prop.propietario.requiere_aprobacion)
        invalido = self._cupo_invalido(tid, pid, cuando)
        if invalido is not None:
            return invalido
        cita = CitaSim(
            id=uid(self.refs.escenario.id, "cita", str(len(self.citas))),
            tenant_id=tid,
            lead_id=lead.id,
            property_id=pid,
            scheduled_at=cuando.isoformat(),
            status="pending_approval" if pendiente else "scheduled",
            notes=data.get("notes"),
        )
        self.citas.append(cita)
        return ok(
            {
                "appointment_id": cita.id,
                "pending_approval": pendiente,
                "appointment": self.cita_publica(cita, lead),
            },
            201,
        )

    def _cita_del_lead(self, data: dict[str, Any], lead: LeadSim | None) -> CitaSim | None:
        return next(
            (
                c
                for c in self.citas
                if lead and c.id == data.get("appointment_id") and c.lead_id == lead.id
            ),
            None,
        )

    def _notificar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        cita = self._cita_del_lead(data, lead)
        if cita is None:
            return error(404, "NOT_FOUND", "Appointment not found")
        self.notificaciones.append(cita.id)
        return ok({"whatsapp_sent": True, "email_sent": False})

    def _citas(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        propias = sorted(
            (c for c in self.citas if c.lead_id == lead.id), key=lambda c: c.scheduled_at
        )
        return ok({"appointments": [self.cita_publica(c, lead) for c in propias]})

    def _cancelar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        cita = self._cita_del_lead(data, lead)
        if cita is None:
            return error(404, "NOT_FOUND", "Appointment not found")
        if cita.status == "completed":
            return error(409, "INVALID_STATE", "La cita ya se realizó")
        if cita.status == "cancelled":
            return ok({"appointment_id": cita.id, "status": "cancelled"}, deduplicated=True)
        cita.status = "cancelled"
        self.cancelaciones.append(cita.id)
        return ok({"appointment_id": cita.id, "status": "cancelled"})

    # -----------------------------------------------------------

    def _cupos_libres(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        pid = data.get("property_id")
        prop = self.propiedad(tid, pid)
        if prop is None or not pid:
            return error(404, "NOT_FOUND", "Recurso no encontrado")
        if not self.disponible(pid):
            return self._no_disponible()
        desde = None
        if data.get("date_from"):
            try:
                desde = dt.date.fromisoformat(str(data["date_from"])[:10])
            except ValueError:
                return error(400, "VALIDATION_ERROR", "date_from inválido")
        limite = int(data.get("limit") or 9)
        slots = self.agenda(tid, pid).libres(desde, limite)
        aprobacion = bool(prop.propietario and prop.propietario.requiere_aprobacion)
        return ok(
            {
                "timezone": self.tenants[tid].zona_horaria,
                "duration_minutes": 60,
                "requires_approval": aprobacion,
                "slots": slots,
                **({} if slots else {"message": "Sin cupos libres en los próximos 14 días"}),
            }
        )

    def _cita_objetivo(self, data: dict[str, Any], lead: LeadSim) -> CitaSim | None:
        if data.get("appointment_id"):
            return next(
                (c for c in self.citas if c.id == data["appointment_id"] and c.lead_id == lead.id),
                None,
            )
        activas = self.citas_activas(lead.id)
        pendientes = [c for c in activas if c.client_confirmation == "pending"]
        return (pendientes or activas or [None])[0]

    def _reprogramar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        cita = self._cita_objetivo(data, lead)
        if cita is None:
            return error(404, "NOT_FOUND", "Recurso no encontrado")
        if cita.status not in ACTIVAS:
            return error(409, "INVALID_STATE", "La cita ya no está activa")
        try:
            cuando = dt.datetime.fromisoformat(str(data.get("scheduled_at")))
        except ValueError:
            return error(400, "VALIDATION_ERROR", "scheduled_at inválido")
        if cuando.tzinfo is None or cuando <= self.ahora:
            return error(400, "VALIDATION_ERROR", "La fecha de la cita debe ser futura")
        if cita.rescheduled_count >= MAX_REPROGRAMACIONES:
            self.escalaciones.append(
                EscalacionSim(
                    id=uid(self.refs.escenario.id, "escalacion", str(len(self.escalaciones))),
                    ticket=f"ESC-{len(self.escalaciones) + 1:04d}",
                    lead_id=lead.id,
                    reason="user_request",
                    priority="normal",
                    detail="Pidió reprogramar otra vez una cita que ya llegó al máximo",
                )
            )
            return httpx.Response(
                409,
                json={
                    "success": False,
                    "reason": "reschedule_limit",
                    "escalated": True,
                    "error": {
                        "code": "RESCHEDULE_LIMIT",
                        "message": "La cita llegó al máximo de reprogramaciones",
                    },
                },
            )
        invalido = self._cupo_invalido(tid, cita.property_id, cuando, ignorar=cita.id)
        if invalido is not None:
            return invalido
        anterior = cita.scheduled_at
        prop = self.props[cita.property_id][1] if cita.property_id in self.props else None
        pendiente = bool(prop and prop.propietario and prop.propietario.requiere_aprobacion)
        cita.scheduled_at = cuando.isoformat()
        cita.rescheduled_count += 1
        cita.client_confirmation = "not_requested"
        cita.status = "pending_approval" if pendiente else "scheduled"
        self.reprogramaciones.append(cita.id)
        return ok(
            {
                "appointment_id": cita.id,
                "scheduled_at": cita.scheduled_at,
                "previous_scheduled_at": anterior,
                "status": cita.status,
                "pending_approval": pendiente,
                "rescheduled_count": cita.rescheduled_count,
                "max_reschedules": MAX_REPROGRAMACIONES,
            }
        )

    def _confirmar_asistencia(
        self, tid: str, data: dict[str, Any], lead: LeadSim | None
    ) -> httpx.Response:
        if lead is None:
            return error(403, "FORBIDDEN", "Acceso denegado")
        if data.get("response") not in ("yes", "no"):
            return error(400, "VALIDATION_ERROR", "response debe ser yes o no")
        cita = self._cita_objetivo(data, lead)
        if cita is None:
            return error(404, "NOT_FOUND", "Recurso no encontrado")
        if cita.status not in ACTIVAS:
            return error(409, "INVALID_STATE", "La cita ya no está activa")
        si = data["response"] == "yes"
        ya = cita.client_confirmation == ("confirmed" if si else "declined")
        cita.client_confirmation = "confirmed" if si else "declined"
        if si:
            self.confirmaciones.append(cita.id)
        elif not ya:
            if self.cancelar_con_no:
                cita.status = "cancelled"
            self.declinadas.append(cita.id)
        return ok(
            {
                "appointment_id": cita.id,
                "recorded": cita.client_confirmation,
                "status": cita.status,
                "already": ya,
                "offer_rebook": not si,
            }
        )

    # ------------------------------------------------------------------ escalación

    def _escalar(self, tid: str, data: dict[str, Any], lead: LeadSim | None) -> httpx.Response:
        reason = str(data.get("reason") or "")
        if len(reason) < 5:
            return error(400, "VALIDATION_ERROR", "reason es obligatorio")
        lead_id = data.get("lead_id")
        if lead_id and (lead is None or lead_id != lead.id):
            return error(404, "NOT_FOUND", "Lead not found")
        for e in self.escalaciones:
            if e.lead_id == lead_id and e.reason == reason and e.status in ("open", "in_progress"):
                e.historial += 1
                return httpx.Response(
                    200,
                    json={
                        "success": True,
                        "action": "updated",
                        "deduplicated": True,
                        "source": "pre_check",
                        "data": {
                            "escalation_id": e.id,
                            "ticket_number": e.ticket,
                            "history_count": e.historial,
                        },
                    },
                )
        esc = EscalacionSim(
            id=uid(self.refs.escenario.id, "escalacion", str(len(self.escalaciones))),
            ticket=f"ESC-{len(self.escalaciones) + 1:04d}",
            lead_id=lead_id,
            reason=reason,
            priority=str(data.get("priority") or "normal"),
            detail=data.get("reason_detail"),
        )
        self.escalaciones.append(esc)
        return ok(
            {
                "escalation_id": esc.id,
                "ticket_number": esc.ticket,
                "escalation": {
                    "id": esc.id,
                    "ticket_number": esc.ticket,
                    "reason": esc.reason,
                    "priority": esc.priority,
                    "status": esc.status,
                    "origin": "automatic",
                },
            },
            201,
        )
