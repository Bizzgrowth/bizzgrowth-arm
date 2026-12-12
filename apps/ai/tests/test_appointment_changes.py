"""Reprogramar_cita y confirmar_asistencia contra un bot-gateway simulado (respx)."""

import json

import httpx
import respx
from conftest import GW, LEAD_ID, PHONE, TENANT_ID

from tools.runtime import ToolRuntime
from tools.runtime.common import normalize_answer
from tools.state import RunState

NEW_AT = "2026-12-11T16:00:00-05:00"
ALT = [
    {
        "start": "2026-12-11T17:00:00-05:00",
        "end": "2026-12-11T18:00:00-05:00",
        "label": "viernes 11 de diciembre, 5:00 p. m.",
    }
]


def make_runtime(gateway, **state_kw) -> ToolRuntime:
    state = RunState(
        tenant_id=TENANT_ID,
        phone=PHONE,
        lead_id=state_kw.pop("lead_id", LEAD_ID),
        **state_kw,
    )
    return ToolRuntime(gateway, state, max_properties=3)


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def body_of(route) -> dict:
    return json.loads(route.calls.last.request.content)


def appts(**extra):
    return [
        {"id": "a2", "scheduled_at": "2026-12-10T10:00:00-05:00", "status": "confirmed"},
        {"id": "a1", "scheduled_at": "2026-12-05T10:00:00-05:00", "status": "scheduled", **extra},
        {"id": "a0", "scheduled_at": "2026-12-01T10:00:00-05:00", "status": "cancelled"},
    ]


# ------------------------------------------------------------------ reprogramar_cita


@respx.mock
async def test_reprogramar_mueve_la_cita_mas_proxima(gateway):
    route = respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=ok(
            {
                "appointment_id": "a1",
                "scheduled_at": NEW_AT,
                "previous_scheduled_at": "2026-12-05T10:00:00-05:00",
                "status": "scheduled",
                "pending_approval": False,
                "rescheduled_count": 1,
                "max_reschedules": 2,
            }
        )
    )
    notify = respx.post(f"{GW}/notify-appointment").mock(return_value=ok({}))
    rt = make_runtime(gateway, appointments=appts())
    rt.state.tool_cache["consultar_disponibilidad:{}"] = {"success": True}
    res = await rt.execute(
        "reprogramar_cita", {"scheduled_at": NEW_AT, "motivo": "  Le  queda mejor el viernes "}
    )
    assert res["success"]
    assert body_of(route) == {
        "tenant_id": TENANT_ID,
        "appointment_id": "a1",
        "scheduled_at": NEW_AT,
        "reason": "Le queda mejor el viernes",
    }
    assert "appointment_rescheduled" in rt.state.actions
    a1 = next(a for a in rt.state.appointments if a["id"] == "a1")
    assert a1["scheduled_at"] == NEW_AT and a1["rescheduled_count"] == 1
    assert not notify.called  # la API avisa al asesor y al propietario
    assert rt.state.tool_cache == {}  # los cupos cambiaron


@respx.mock
async def test_reprogramar_por_id_y_con_aprobacion_del_propietario(gateway):
    route = respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=ok(
            {"appointment_id": "a2", "status": "pending_approval", "pending_approval": True}
        )
    )
    rt = make_runtime(gateway, appointments=appts())
    res = await rt.execute("reprogramar_cita", {"scheduled_at": NEW_AT, "appointment_id": "a2"})
    assert body_of(route)["appointment_id"] == "a2" and "reason" not in body_of(route)
    assert res["pending_owner_approval"] is True and "propietario" in res["message_for_client"]


@respx.mock
async def test_reprogramar_cupo_ocupado_ofrece_alternativas(gateway):
    respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=httpx.Response(
            409,
            json={
                "success": False,
                "reason": "slot_taken",
                "error": {"code": "SLOT_TAKEN", "message": "Ese horario acaba de ocuparse"},
                "alternatives": ALT,
            },
        )
    )
    rt = make_runtime(gateway, appointments=appts())
    res = await rt.execute("reprogramar_cita", {"scheduled_at": NEW_AT})
    assert res["success"] is False and res["alternatives"] == ALT
    assert "viernes 11 de diciembre, 5:00 p. m." in res["message_for_client"]
    assert "appointment_rescheduled" not in rt.state.actions


@respx.mock
async def test_reprogramar_tope_explica_que_un_asesor_lo_contacta(gateway):
    respx.post(f"{GW}/reschedule-appointment").mock(
        return_value=httpx.Response(
            409,
            json={
                "success": False,
                "reason": "reschedule_limit",
                "escalated": True,
                "error": {"code": "RESCHEDULE_LIMIT", "message": "Máximo de reprogramaciones"},
            },
        )
    )
    rt = make_runtime(gateway, appointments=appts())
    res = await rt.execute("reprogramar_cita", {"scheduled_at": NEW_AT})
    assert res["success"] is False and res["error_code"] == "RESCHEDULE_LIMIT"
    assert "asesor lo contactará" in res["note"]
    assert rt.state.actions == ["reschedule_escalated"] and not rt.state.escalated


@respx.mock
async def test_reprogramar_valida_formato_lead_y_citas(gateway):
    route = respx.post(f"{GW}/reschedule-appointment").mock(return_value=ok({}))
    respx.get(f"{GW}/get-appointments").mock(return_value=ok({"appointments": []}))
    rt = make_runtime(gateway, appointments=appts())
    assert (await rt.execute("reprogramar_cita", {"scheduled_at": "viernes 4pm"}))[
        "success"
    ] is False
    sin_lead = make_runtime(gateway, lead_id=None)
    assert (await sin_lead.execute("reprogramar_cita", {"scheduled_at": NEW_AT}))[
        "success"
    ] is False
    vacio = make_runtime(gateway)
    res = await vacio.execute("reprogramar_cita", {"scheduled_at": NEW_AT})
    assert res["success"] is False and "No hay citas activas" in res["error"]
    otra = await rt.execute("reprogramar_cita", {"scheduled_at": NEW_AT, "appointment_id": "a0"})
    assert otra["success"] is False  # cancelada: no se reprograma
    assert not route.called


# --------------------------------------------------------------- confirmar_asistencia


@respx.mock
async def test_confirmar_asistencia_si_prefiere_la_pendiente(gateway):
    route = respx.post(f"{GW}/confirm-attendance").mock(
        return_value=ok(
            {
                "appointment_id": "a2",
                "recorded": "confirmed",
                "status": "confirmed",
                "already": False,
            }
        )
    )
    citas = appts()
    citas[0]["client_confirmation"] = "pending"  # a2 (no la más próxima) es la pendiente
    rt = make_runtime(gateway, appointments=citas)
    res = await rt.execute("confirmar_asistencia", {"respuesta": "Sí"})
    assert res["success"] and body_of(route) == {
        "tenant_id": TENANT_ID,
        "appointment_id": "a2",
        "response": "yes",
    }
    assert "attendance_confirmed" in rt.state.actions and "SÍ asiste" in res["note"]
    assert next(a for a in rt.state.appointments if a["id"] == "a2")["client_confirmation"] == (
        "confirmed"
    )


@respx.mock
async def test_confirmar_asistencia_no_cancela_y_ofrece_reagendar(gateway):
    route = respx.post(f"{GW}/confirm-attendance").mock(
        return_value=ok(
            {
                "appointment_id": "a1",
                "recorded": "declined",
                "status": "cancelled",
                "offer_rebook": True,
            }
        )
    )
    rt = make_runtime(gateway, appointments=appts(client_confirmation="pending"))
    res = await rt.execute("confirmar_asistencia", {"respuesta": "no", "appointment_id": "a1"})
    assert res["success"] and body_of(route)["response"] == "no"
    assert "attendance_declined" in rt.state.actions
    assert "CANCELADA" in res["note"] and "reagendar" in res["note"]
    assert "a1" not in [a["id"] for a in rt.state.appointments]


@respx.mock
async def test_confirmar_asistencia_respuesta_ambigua_no_llama_a_la_api(gateway):
    route = respx.post(f"{GW}/confirm-attendance").mock(return_value=ok({}))
    rt = make_runtime(gateway, appointments=appts(client_confirmation="pending"))
    res = await rt.execute("confirmar_asistencia", {"respuesta": "tal vez"})
    assert res["success"] is False and "pregúntale" in res["error"]
    assert not route.called


@respx.mock
async def test_confirmar_asistencia_error_de_la_api_se_entrega(gateway):
    respx.post(f"{GW}/confirm-attendance").mock(
        return_value=httpx.Response(
            409, json={"success": False, "error": {"code": "INVALID_STATE", "message": "x"}}
        )
    )
    rt = make_runtime(gateway, appointments=appts())
    res = await rt.execute("confirmar_asistencia", {"respuesta": "si"})
    assert res["success"] is False and res["error_code"] == "INVALID_STATE"
    assert rt.state.actions == []


def test_normalize_answer():
    for v in ("si", "Sí", "SI.", "yes", "confirmo", " voy "):
        assert normalize_answer(v) == "yes", v
    for v in ("no", "NO", "no puedo", "no voy"):
        assert normalize_answer(v) == "no", v
    for v in ("", None, "quizás", "sí pero tarde"):
        assert normalize_answer(v) is None, v
