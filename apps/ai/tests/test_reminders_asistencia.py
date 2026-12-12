"""Recordatorios por defecto = solo el final, 1 h antes, con SÍ/NO; un NO no cancela solo;
la visita confirmada que se mueve vuelve a quedar pendiente (o se re-confirma sola con la
confirmación automática). El Empleado IA dice solo lo que la API devolvió para ESA cita.
"""

import datetime as dt

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, PROP_A, TENANT_ID, make_payload

from agent.assistant import resolve
from agent.assistant.sections.current import _confirmation_note
from agent.prompts import build_system_instruction
from app.assistant_schemas import RemindersNode
from tools.runtime import ToolRuntime
from tools.runtime.confirmation_note import CONFIRMED, PENDING, RECONFIRM, confirmation_note
from tools.runtime.reminders_note import reminders_note
from tools.state import RunState

NOW = dt.datetime(2026, 11, 25, 10, 0, tzinfo=dt.UTC)  # miércoles 5:00 en Bogotá
VISIT = "2026-11-25T08:00:00-05:00"
# Lo que devuelve la API con los valores por defecto nuevos: agendada a las 5:00 para las 8:00.
ONLY_FINAL = {
    "pending_approval": False,
    "first": {"status": "off", "at": None, "label": None, "hours_before": 24},
    "final": {
        "status": "planned",
        "at": "2026-11-25T07:00:00-05:00",
        "label": "hoy a las 7:00 a. m.",
        "hours_before": 1,
        "asks_confirmation": True,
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
    prompt = build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=a,
    )
    return a, prompt


def _runtime(gateway, **kw) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, phone=PHONE, lead_id=LEAD_ID, **kw)
    return ToolRuntime(gateway, state, max_properties=3)


def ok(data, status=200):
    return httpx.Response(status, json={"success": True, "data": data})


# ------------------------------------------------------------------ valores por defecto


def test_valores_por_defecto_del_nodo_como_contracts():
    node = RemindersNode()
    assert (node.first_reminder, node.final_reminder, node.final_reminder_hours) == (
        False,
        True,
        1,
    )
    assert node.ask_confirmation is True and node.decline_cancels is False


def test_la_nota_dice_te_escribo_hoy_a_las_7_para_confirmar():
    note = reminders_note(ONLY_FINAL) or ""
    assert "hoy a las 7:00 a. m., para que confirme si asiste (SÍ/NO)" in note
    assert "24" not in note and ";" not in note


def test_el_prompt_dice_que_un_no_no_cancela_solo_salvo_que_la_inmobiliaria_lo_elija():
    _, p = _prompt()
    assert "Si no va, la cita NO se cancela sola (se avisa al asesor)" in p
    _, p_cancel = _prompt({"reminders": {"decline_cancels": True}})
    assert "Si no va, la cita se cancela:" in p_cancel


def test_el_contexto_de_una_cita_con_no_que_sigue_agendada():
    a, _ = _prompt()
    note = _confirmation_note({"status": "scheduled", "client_confirmation": "declined"}, a)
    assert "NO podrá asistir" in note and "sigue agendada" in note


# ------------------------------------------------------------- confirmada o pendiente


def test_nota_de_confirmacion_segun_el_estado():
    assert confirmation_note("confirmed") == CONFIRMED
    assert confirmation_note("scheduled") == PENDING
    assert confirmation_note("scheduled", "confirmed") == RECONFIRM
    assert confirmation_note("pending_approval") is None


@respx.mock
async def test_solicitar_cita_sin_confirmacion_automatica_no_dice_confirmada(gateway):
    respx.post(f"{GW}/create-appointment").mock(
        return_value=ok(
            {
                "appointment_id": "ap1",
                "pending_approval": False,
                "appointment": {"status": "scheduled"},
                "reminders": ONLY_FINAL,
            },
            201,
        )
    )
    respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    res = await _runtime(gateway).execute(
        "solicitar_cita", {"scheduled_at": VISIT, "property_id": PROP_A}
    )
    assert res["confirmation_note"] == PENDING
    assert res["reminders_note"] == reminders_note(ONLY_FINAL)


@respx.mock
async def test_reprogramar_una_confirmada_queda_pendiente_de_reconfirmar(gateway):
    respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=ok(
            {
                "appointment_id": "a1",
                "scheduled_at": "2026-11-26T11:00:00-05:00",
                "status": "scheduled",
                "pending_approval": False,
                "rescheduled_count": 1,
                "reminders": ONLY_FINAL,
            }
        )
    )
    rt = _runtime(
        gateway, appointments=[{"id": "a1", "scheduled_at": VISIT, "status": "confirmed"}]
    )
    res = await rt.execute("reprogramar_cita", {"scheduled_at": "2026-11-26T11:00:00-05:00"})
    assert res["confirmation_note"] == RECONFIRM
    assert rt.state.appointments[0]["status"] == "scheduled"


@respx.mock
async def test_reprogramar_con_confirmacion_automatica_dice_confirmada(gateway):
    respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=ok(
            {
                "appointment_id": "a1",
                "scheduled_at": "2026-11-26T11:00:00-05:00",
                "status": "confirmed",
                "pending_approval": False,
                "rescheduled_count": 1,
                "reminders": ONLY_FINAL,
            }
        )
    )
    rt = _runtime(
        gateway, appointments=[{"id": "a1", "scheduled_at": VISIT, "status": "confirmed"}]
    )
    res = await rt.execute("reprogramar_cita", {"scheduled_at": "2026-11-26T11:00:00-05:00"})
    assert res["confirmation_note"] == CONFIRMED


# ------------------------------------------------------------------------- NO del cliente


@respx.mock
async def test_un_no_que_no_cancela_deja_la_cita_y_pregunta_si_reagendar(gateway):
    respx.post(f"{GW}/confirm-attendance").mock(
        return_value=ok(
            {
                "appointment_id": "a1",
                "recorded": "declined",
                "status": "scheduled",
                "offer_rebook": True,
            }
        )
    )
    rt = _runtime(
        gateway,
        appointments=[
            {
                "id": "a1",
                "scheduled_at": VISIT,
                "status": "scheduled",
                "client_confirmation": "pending",
            }
        ],
    )
    res = await rt.execute("confirmar_asistencia", {"respuesta": "no", "appointment_id": "a1"})
    assert "NO se canceló" in res["note"] and "reagendarla" in res["note"]
    assert "CANCELADA" not in res["note"]
    assert rt.state.appointments[0]["client_confirmation"] == "declined"
    assert "attendance_declined" in rt.state.actions
