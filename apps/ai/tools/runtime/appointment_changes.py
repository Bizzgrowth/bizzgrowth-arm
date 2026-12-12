"""Cambios sobre una cita existente: reprogramar y confirmar asistencia (mixin de ToolRuntime).

 `reprogramar_cita` → `reschedule-appointment`: la API mueve la MISMA cita (la base valida
el cupo), reinicia recordatorios, avisa al asesor y al propietario y lleva la cuenta (máximo
`max_reschedules`; al pasarlo abre una escalación). La IA no llama notify-appointment.
 `confirmar_asistencia` → `confirm-attendance`: registra el SÍ/NO al recordatorio de 24 h
cuando el texto del cliente no fue inequívoco; un NO cancela la cita (no cuenta como tardía).
"""

from __future__ import annotations

from typing import Any

from tools.gateway import GatewayClient
from tools.runtime.common import ISO8601, normalize_answer
from tools.runtime.confirmation_note import confirmation_note
from tools.runtime.reminders_note import reminders_note
from tools.state import RunState

RESCHEDULE_LIMIT_NOTE = (
    "Esta cita ya no se puede reprogramar por chat (llegó al máximo de cambios). Ya se avisó a "
    "un asesor: dile al cliente que un asesor lo contactará para coordinar la nueva hora. No "
    "canceles ni agendes otra cita por tu cuenta."
)
DECLINED_NOTE = (
    "Quedó registrado que el cliente NO asiste: la cita quedó CANCELADA y el asesor ya fue "
    "avisado. Responde con empatía"
)
# sin «Cancelar la visita si responde NO», la visita sigue agendada y se avisa al asesor.
DECLINED_KEPT_NOTE = (
    "Quedó registrado que el cliente NO podrá asistir y el asesor ya fue avisado. La visita NO se "
    "canceló: sigue agendada. Responde con empatía y pregúntale si prefiere reagendarla"
)


class AppointmentChangeTools:
    """reprogramar_cita y confirmar_asistencia (usa los ayudantes de AppointmentTools)."""

    gw: GatewayClient
    state: RunState

    # Los aportan AppointmentTools / ToolRuntime.
    async def _active_appointments(self) -> list[dict[str, Any]]:
        raise NotImplementedError

    async def _slot_conflict(
        self, result: dict[str, Any], property_id: str | None
    ) -> dict[str, Any] | None:
        raise NotImplementedError

    def _forget_availability(self) -> None:
        raise NotImplementedError

    # --------------------------------------------------------------- reprogramar

    async def _tool_reprogramar_cita(
        self,
        scheduled_at: str = "",
        appointment_id: str | None = None,
        motivo: str | None = None,
    ) -> dict[str, Any]:
        if not self.state.lead_id:
            return {"success": False, "error": "No hay una cita del cliente en este turno"}
        if not scheduled_at or not ISO8601.match(scheduled_at):
            return {
                "success": False,
                "error": "scheduled_at debe ser ISO 8601 con zona, ej. 2026-03-15T10:00:00-05:00",
            }
        candidates = await self._active_appointments()
        if appointment_id:
            candidates = [a for a in candidates if a.get("id") == appointment_id]
        if not candidates:
            return {"success": False, "error": "No hay citas activas para reprogramar"}
        target = candidates[0]
        body: dict[str, Any] = {
            "tenant_id": self.state.tenant_id,
            "appointment_id": target["id"],
            "scheduled_at": scheduled_at,
        }
        reason = " ".join(str(motivo or "").split())[:500]
        if reason:
            body["reason"] = reason
        result = await self.gw.reschedule_appointment(body)
        if result.get("error_code") == "RESCHEDULE_LIMIT":
            self.state.record_action("reschedule_escalated")
            result["note"] = RESCHEDULE_LIMIT_NOTE
            return result
        slot = await self._slot_conflict(result, target.get("property_id"))
        if slot is not None:
            return slot
        if not result.get("success"):
            return result
        data = result.get("data") or {}
        self._forget_availability()
        self.state.record_action("appointment_rescheduled")
        new_at = str(data.get("scheduled_at") or scheduled_at)
        previous_status = target.get("status")
        for appt in self.state.appointments:
            if appt.get("id") == target["id"]:
                appt["scheduled_at"] = new_at
                appt["status"] = data.get("status", appt.get("status"))
                appt["rescheduled_count"] = data.get("rescheduled_count")
        self.state.learn({"dates": [f"Visita reprogramada para {new_at}"]})
        # con la nueva hora cambian los recordatorios; el plan lo trae la API.
        note = reminders_note(data.get("reminders"))
        if note:
            result["reminders_note"] = note
        # la confirmación era para la hora anterior: decir solo el estado real.
        status_note = confirmation_note(data.get("status"), previous_status)
        if status_note:
            result["confirmation_note"] = status_note
        if data.get("pending_approval"):
            result["pending_owner_approval"] = True
            result["message_for_client"] = (
                "Listo, pedí el cambio de hora al propietario. Te aviso apenas lo confirme."
            )
        return result

    # ---------------------------------------------------------------- asistencia

    async def _tool_confirmar_asistencia(
        self, respuesta: str = "", appointment_id: str | None = None
    ) -> dict[str, Any]:
        if not self.state.lead_id:
            return {"success": False, "error": "No hay una cita del cliente en este turno"}
        answer = normalize_answer(respuesta)
        if answer is None:
            return {
                "success": False,
                "error": "respuesta debe ser 'si' o 'no'; si no está claro, pregúntale al cliente",
            }
        candidates = await self._active_appointments()
        if appointment_id:
            candidates = [a for a in candidates if a.get("id") == appointment_id]
        else:
            pending = [a for a in candidates if a.get("client_confirmation") == "pending"]
            candidates = pending or candidates
        if not candidates:
            return {"success": False, "error": "No hay citas activas para confirmar"}
        target = candidates[0]
        result = await self.gw.confirm_attendance(
            {"tenant_id": self.state.tenant_id, "appointment_id": target["id"], "response": answer}
        )
        if not result.get("success"):
            return result
        data = result.get("data") or {}
        recorded = data.get("recorded") or ("confirmed" if answer == "yes" else "declined")
        if recorded == "declined" and data.get("status") not in (None, "cancelled"):
            # la inmobiliaria no cancela sola con un NO: la visita sigue y el asesor sabe.
            self.state.record_action("attendance_declined")
            for appt in self.state.appointments:
                if appt.get("id") == target["id"]:
                    appt["client_confirmation"] = "declined"
            result["note"] = DECLINED_KEPT_NOTE + (
                " u otra fecha." if data.get("offer_rebook", True) else "."
            )
        elif recorded == "declined":
            self.state.record_action("attendance_declined")
            self._forget_availability()
            self.state.appointments = [
                a for a in self.state.appointments if a.get("id") != target["id"]
            ]
            rebook = data.get("offer_rebook", True)
            result["note"] = DECLINED_NOTE + (
                " y ofrece reagendar otra fecha." if rebook else " (no ofrezcas reagendar)."
            )
        else:
            self.state.record_action("attendance_confirmed")
            for appt in self.state.appointments:
                if appt.get("id") == target["id"]:
                    appt["client_confirmation"] = "confirmed"
            result["note"] = "Quedó registrado que el cliente SÍ asiste: agradécele en una frase."
        return result
