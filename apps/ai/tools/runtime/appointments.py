"""Tools de disponibilidad y citas (mixin de ToolRuntime).

`consultar_disponibilidad` pide a la API los CUPOS LIBRES (`get-free-slots`: propietario ∩
asesor − citas − bloqueos − festivos − anticipación). La API valida el cupo al agendar y, si dos
clientes piden el mismo, la base deja pasar solo uno: el segundo recibe 409 `SLOT_TAKEN` con
`alternatives`, que se entregan al modelo con una disculpa breve. Aquí ya no se pre-valida contra
las franjas del propietario (lo hace la API con la zona horaria de la inmobiliaria).
"""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable
from typing import Any

from tools.gateway import GatewayClient
from tools.runtime.common import (
    ACTIVE_APPOINTMENT_STATUSES,
    DATE_RE,
    ISO8601,
    PROPERTY_NOT_AVAILABLE,
    SLOT_ERROR_NOTE,
    UNAVAILABLE_MESSAGE,
    free_slot_label,
    free_slots_message,
    is_slot_error,
    logger,
    requested_slot_result,
    slot_error_message,
    slots_message,
)
from tools.runtime.confirmation_note import confirmation_note
from tools.runtime.reminders_note import reminders_note
from tools.state import RunState

MISSING_PHONE_NOTE = (
    "El cliente NO tiene celular registrado (WhatsApp lo ocultó): pídele un celular de contacto "
    "para la visita si aún no lo has pedido; la cita ya quedó agendada, no la canceles."
)

AVAILABILITY_TOOL = "consultar_disponibilidad"

# hora pedida por el cliente («2026-12-09T10:00», con o sin zona; o «10:00» + `desde`).
_FULL_AT_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$"
)
_HOUR_RE = re.compile(r"^(\d{1,2}):(\d{2})$")
HORA_ERROR = (
    "hora debe ser AAAA-MM-DDTHH:MM en la hora de la inmobiliaria (p. ej. 2026-12-09T10:00), "
    "o HH:MM junto con desde=AAAA-MM-DD"
)


def requested_at(hora: object, day: str = "") -> str | None:
    """La hora pedida en el formato de la API (`at`), o None si no se entiende."""
    text = str(hora or "").strip()
    if _FULL_AT_RE.match(text):
        date, _, rest = text.replace(" ", "T", 1).partition("T")
        hh, _, tail = rest.partition(":")
        return f"{date}T{int(hh):02d}:{tail}"
    m = _HOUR_RE.match(text)
    if m and day:
        return f"{day}T{int(m.group(1)):02d}:{m.group(2)}"
    return None


class AppointmentTools:
    """consultar_disponibilidad, solicitar_cita y cancelar_cita (+ ayudantes de citas)."""

    gw: GatewayClient
    state: RunState
    # Lo aporta `SearchLeadTools` en `ToolRuntime` (actualización del lead tras la cita).
    _tool_actualizar_lead: Callable[..., Awaitable[dict[str, Any]]]

    # ------------------------------------------------------------------ ayudantes

    def _unavailable(self, property_id: str) -> dict[str, Any]:
        self.state.unavailable_property_ids.add(property_id)
        return {
            "success": False,
            "error": UNAVAILABLE_MESSAGE,
            "error_code": PROPERTY_NOT_AVAILABLE,
            "property_available": False,
        }

    def _note_unavailable(self, property_id: str | None, result: dict[str, Any]) -> bool:
        """Si la API respondió 409 PROPERTY_NOT_AVAILABLE, lo recuerda para el resto del turno."""
        if property_id and result.get("error_code") == PROPERTY_NOT_AVAILABLE:
            self.state.unavailable_property_ids.add(property_id)
            self.state.properties_seen.pop(property_id, None)
            result["property_available"] = False
            return True
        return False

    def _forget_availability(self) -> None:
        """Los cupos cambiaron (cita creada/movida o cupo ocupado): no se reusa la caché."""
        prefix = f"{AVAILABILITY_TOOL}:"
        for key in [k for k in self.state.tool_cache if k.startswith(prefix)]:
            del self.state.tool_cache[key]

    def _slot_error(self, result: dict[str, Any]) -> dict[str, Any] | None:
        """409 de cupo (ocupado / fuera de disponibilidad) → disculpa + alternativas."""
        if not is_slot_error(result):
            return None
        self._forget_availability()
        result["message_for_client"] = slot_error_message(result)
        result["note"] = SLOT_ERROR_NOTE
        return result

    async def _slot_conflict(
        self, result: dict[str, Any], property_id: str | None
    ) -> dict[str, Any] | None:
        """409 de cupo SIN alternativas: se consultan de nuevo los cupos libres reales para que el
        modelo ofrezca otras horas (nunca un error ni horas inventadas)."""
        slot = self._slot_error(result)
        if slot is None:
            return None
        alternatives = slot.get("alternatives")
        if (isinstance(alternatives, list) and alternatives) or not property_id:
            return slot
        body: dict[str, Any] = {"tenant_id": self.state.tenant_id, "property_id": property_id}
        if self.state.lead_id:
            body["lead_id"] = self.state.lead_id
        fresh = await self.gw.get_free_slots(body)
        slots = (fresh.get("data") or {}).get("slots") or [] if fresh.get("success") else []
        if slots:
            slot["alternatives"] = slots[:9]
            slot["message_for_client"] = slot_error_message(slot)
        return slot

    async def _active_appointments(self) -> list[dict[str, Any]]:
        """Citas activas del lead (contexto del turno; si no hay, se consultan a la API)."""
        candidates = [
            a for a in self.state.appointments if a.get("status") in ACTIVE_APPOINTMENT_STATUSES
        ]
        if not candidates and self.state.lead_id:
            resp = await self.gw.get_appointments(
                {"tenant_id": self.state.tenant_id, "lead_id": self.state.lead_id}
            )
            if resp.get("success"):
                listed = (resp.get("data") or {}).get("appointments", [])
                candidates = [a for a in listed if a.get("status") in ACTIVE_APPOINTMENT_STATUSES]
        return sorted(candidates, key=lambda a: str(a.get("scheduled_at", "")))

    # ------------------------------------------------------------- disponibilidad

    async def _tool_consultar_disponibilidad(
        self, property_id: str = "", desde: str | None = None, hora: str | None = None
    ) -> dict[str, Any]:
        if not property_id:
            return {"success": False, "error": "property_id es requerido"}
        if self.state.is_unavailable(property_id):
            return self._unavailable(property_id)
        body: dict[str, Any] = {"tenant_id": self.state.tenant_id, "property_id": property_id}
        if self.state.lead_id:
            body["lead_id"] = self.state.lead_id
        day = str(desde or "").strip()[:10] if desde and DATE_RE.match(str(desde).strip()) else ""
        if hora:
            # verificar ESA hora (el mismo cálculo con que la API agenda).
            at = requested_at(hora, day)
            if at is None:
                return {"success": False, "error": HORA_ERROR}
            body["at"] = at
        elif day:
            body["date_from"] = day
        result = await self.gw.get_free_slots(body)
        if self._note_unavailable(property_id, result):
            return result
        if not result.get("success"):
            return result
        data = result.get("data") or {}
        requested = data.get("requested")
        if isinstance(requested, dict):
            requested_slot_result(result)
            slots = [requested] if requested.get("available") else requested.get("alternatives")
        else:
            slots = data.get("slots") or []
            result["message_for_client"] = free_slots_message(slots)
        # los cupos reales del turno (lo único que `ofrecer_opciones` acepta en horarios).
        for slot in slots or []:
            start = str(slot.get("start") or "").strip()
            if start:
                self.state.offered_slots[start] = free_slot_label(slot)
        return result

    # ----------------------------------------------------------------------- citas

    async def _tool_solicitar_cita(
        self,
        scheduled_at: str = "",
        property_id: str | None = None,
        duration_minutes: int | None = None,  # noqa: ARG002 — la duración la impone la API
        notes: str | None = None,
        nombre_cliente: str | None = None,
    ) -> dict[str, Any]:
        if not self.state.lead_id:
            return {
                "success": False,
                "error": "Aún no hay registro del cliente; usa actualizar_lead primero",
            }
        if not scheduled_at or not ISO8601.match(scheduled_at):
            return {
                "success": False,
                "error": "scheduled_at debe ser ISO 8601 con zona, ej. 2026-03-15T10:00:00-05:00",
            }

        tid = self.state.tenant_id
        # Nunca se agenda una propiedad que la API reporta como no disponible.
        if property_id and self.state.is_unavailable(property_id):
            return self._unavailable(property_id)

        body: dict[str, Any] = {
            "tenant_id": tid,
            "lead_id": self.state.lead_id,
            "scheduled_at": scheduled_at,
        }
        if property_id:
            body["property_id"] = property_id
        if notes:
            body["notes"] = notes
        # el nombre que dio el cliente viaja con la cita; la API lo guarda antes del aviso.
        client_name = (nombre_cliente or "").strip()[:200]
        if client_name:
            body["client_name"] = client_name

        result = await self.gw.create_appointment(body)
        if self._note_unavailable(property_id, result):
            return result
        slot = await self._slot_conflict(result, property_id)
        if slot is not None:
            return slot
        # 409 legado (API anterior a): el cuerpo conserva available_slots.
        if not result.get("success") and result.get("available_slots"):
            result["message_for_client"] = slots_message(result["available_slots"])
            return result
        if not result.get("success"):
            return result

        data = result.get("data") or {}
        appt_id = data.get("appointment_id", "")
        # el plan real de recordatorios de ESTA cita (lo omitido no se promete).
        note = reminders_note(data.get("reminders"))
        if note:
            result["reminders_note"] = note
        if data.get("deduplicated"):
            return result
        # confirmada (confirmación automática) o pendiente de que el asesor la confirme.
        status_note = confirmation_note((data.get("appointment") or {}).get("status"))
        if status_note:
            result["confirmation_note"] = status_note
        if data.get("missing_phone"):
            # WhatsApp ocultó el número; sin celular el equipo no puede llamar al cliente.
            result["phone_note"] = MISSING_PHONE_NOTE
        self._forget_availability()
        if data.get("pending_approval"):
            result["pending_owner_approval"] = True
            result["message_for_client"] = (
                "He enviado tu solicitud de visita al propietario. Te avisaré cuando confirme la "
                "cita. Mientras tanto, ¿puedo ayudarte con algo más?"
            )
        self.state.record_action("appointment_created")
        title = (self.state.properties_seen.get(property_id or "") or {}).get("title")
        self.state.learn(
            {"dates": [f"Visita solicitada para {scheduled_at}" + (f" ({title})" if title else "")]}
        )
        self.state.appointments.append(
            {
                "id": appt_id,
                "scheduled_at": scheduled_at,
                "status": (data.get("appointment") or {}).get("status", "scheduled"),
                "property_id": property_id,
            }
        )
        if appt_id:
            notified = await self.gw.notify_appointment(tid, appt_id)
            if not notified.get("success"):
                logger.warning("notify-appointment falló: %s", notified.get("error"))
        await self._post_appointment_lead_update(notes, client_name)
        return result

    async def _post_appointment_lead_update(self, notes: str | None, client_name: str = "") -> None:
        update: dict[str, Any] = {"status": "interested"}
        if client_name:
            update["name"] = client_name
        elif notes:
            m = re.search(r"[Nn]ombre:\s*([^,]+)", notes)
            if m:
                update["name"] = m.group(1).strip()
        try:
            await self._tool_actualizar_lead(**update)
        except Exception:  # noqa: BLE001
            logger.warning("auto-update post-cita falló", exc_info=True)

    async def _tool_cancelar_cita(
        self,
        motivo: str = "Cliente solicita cancelar",
        appointment_id: str | None = None,
    ) -> dict[str, Any]:
        tid = self.state.tenant_id
        candidates = await self._active_appointments()
        if appointment_id:
            candidates = [a for a in candidates if a.get("id") == appointment_id]
        if not candidates:
            return {"success": False, "error": "No hay citas activas para cancelar"}
        target = candidates[0]

        result = await self.gw.cancel_appointment(
            {
                "tenant_id": tid,
                "appointment_id": target["id"],
                "reason": motivo,
                "cancelled_by": "client",
            }
        )
        if result.get("success"):
            self.state.record_action("appointment_cancelled")
            self._forget_availability()
            self.state.appointments = [
                a for a in self.state.appointments if a.get("id") != target["id"]
            ]
            return {
                "success": True,
                "appointment_id": target["id"],
                "message": "Cita cancelada exitosamente",
            }
        return result
