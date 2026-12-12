"""El Empleado IA comunica el plan REAL de recordatorios de la cita (lo calcula la API).

Caso real (2026-11-29): cita pedida a las 5:38 para el día siguiente a las 8:00 y el Empleado IA
dijo «te envían un recordatorio 24 horas antes (con SÍ/NO) y otro una hora antes». Ahora el prompt
no da horas fijas y la herramienta entrega solo lo que sí saldrá para ESA cita.
"""

import datetime as dt

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, PROP_A, TENANT_ID, make_payload

from agent.assistant import resolve
from agent.prompts import build_system_instruction
from tools.runtime import ToolRuntime
from tools.runtime.reminders_note import NONE_NOTE, reminders_note
from tools.state import RunState

NOW = dt.datetime(2026, 11, 29, 10, 38, tzinfo=dt.UTC)  # domingo 5:38 en Bogotá
VISIT = "2026-11-30T08:00:00-05:00"

# Lo que devuelve la API para la cita del caso real (primero omitido por el margen de 8 h).
REAL_CASE = {
    "pending_approval": False,
    "first": {
        "status": "too_close",
        "at": None,
        "label": None,
        "hours_before": 24,
        "asks_confirmation": False,
    },
    "final": {
        "status": "planned",
        "at": "2026-11-30T07:00:00-05:00",
        "label": "mañana a las 7:00 a. m.",
        "hours_before": 2,
        "asks_confirmation": True,
    },
}
BOTH = {
    "pending_approval": False,
    "first": {
        "status": "planned",
        "at": "2026-12-01T10:00:00-05:00",
        "label": "el martes 1 de diciembre a las 10:00 a. m.",
        "hours_before": 24,
        "asks_confirmation": True,
    },
    "final": {
        "status": "planned",
        "at": "2026-12-02T08:00:00-05:00",
        "label": "el miércoles 2 de diciembre a las 8:00 a. m.",
        "hours_before": 2,
        "asks_confirmation": False,
    },
}


def _prompt(nodes=None):
    a = resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        bot_prompt=None,
        catalog_url=None,
        block=make_payload(assistant_config={"nodes": nodes or {}}).assistant_config,
        profile=None,
    )
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=a,
    )


# ------------------------------------------------------------------------- prompt


def test_el_prompt_no_promete_horas_fijas_y_remite_al_plan_de_la_cita():
    p = _prompt()
    section = p[p.index("**RECORDATORIOS**") :]
    section = section[: section.index("\n\n")] if "\n\n" in section else section
    assert "reminders_note" in section and "ESA cita" in section
    assert "te escribiré mañana a las 7 a. m. para confirmar" in section
    # Lo que dijo en producción ya no está como afirmación (solo como ejemplo de lo prohibido).
    assert "24 h antes" not in p and "1 h antes" not in p
    assert "Nunca prometas horas fijas" in section


def test_sin_recordatorios_en_el_nodo_no_se_promete_ninguno():
    p = _prompt({"reminders": {"first_reminder": False, "final_reminder": False}})
    assert "No hay recordatorios automáticos de la visita" in p
    assert "reminders_note" not in p


# --------------------------------------------------------------------- nota del plan


def test_caso_real_solo_el_final_con_confirmacion():
    note = reminders_note(REAL_CASE)
    assert note is not None
    assert "mañana a las 7:00 a. m., para que confirme si asiste (SÍ/NO)" in note
    # Lo omitido no se menciona: ni 24 h ni un segundo recordatorio.
    assert "24" not in note and note.count(";") == 0


def test_con_antelacion_los_dos_y_el_si_no_en_el_primero():
    note = reminders_note(BOTH) or ""
    assert "el martes 1 de diciembre a las 10:00 a. m., para que confirme si asiste" in note
    assert (
        "el miércoles 2 de diciembre a las 8:00 a. m., recordatorio final con la dirección" in note
    )


def test_nada_que_enviar_o_sin_plan():
    off = {
        "pending_approval": False,
        "first": {"status": "off", "label": None},
        "final": {"status": "outside_hours", "label": None},
    }
    assert reminders_note(off) == NONE_NOTE
    assert reminders_note(None) is None  # API anterior a no se dice nada
    pending = reminders_note({**REAL_CASE, "pending_approval": True}) or ""
    assert "si el propietario aprueba la visita" in pending


# ------------------------------------------------------------- herramientas (respx)


def _runtime(gateway) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID)
    return ToolRuntime(gateway, state, max_properties=3)


@respx.mock
async def test_solicitar_cita_entrega_el_plan_de_esa_cita(gateway):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=httpx.Response(
            201,
            json={
                "success": True,
                "data": {
                    "appointment_id": "ap1",
                    "pending_approval": False,
                    "appointment": {"status": "scheduled"},
                    "reminders": REAL_CASE,
                },
            },
        )
    )
    respx.post(f"{GW}/notify-appointment").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {}})
    )
    respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {"lead_id": LEAD_ID}})
    )
    res = await _runtime(gateway).execute(
        "solicitar_cita", {"scheduled_at": VISIT, "property_id": PROP_A}
    )
    assert res["success"]
    assert res["reminders_note"] == reminders_note(REAL_CASE)


@respx.mock
async def test_reprogramar_entrega_el_plan_nuevo(gateway):
    respx.get(f"{GW}/get-appointments").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "appointments": [{"id": "a1", "scheduled_at": VISIT, "status": "scheduled"}]
                },
            },
        )
    )
    respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "appointment_id": "a1",
                    "scheduled_at": "2026-12-02T10:00:00-05:00",
                    "status": "scheduled",
                    "pending_approval": False,
                    "rescheduled_count": 1,
                    "reminders": BOTH,
                },
            },
        )
    )
    res = await _runtime(gateway).execute(
        "reprogramar_cita", {"scheduled_at": "2026-12-02T10:00:00-05:00"}
    )
    assert res["success"]
    assert res["reminders_note"] == reminders_note(BOTH)
