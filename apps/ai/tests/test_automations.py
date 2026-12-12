"""Automatizaciones del Empleado IA hacia clientes.

- `/automations/followup`: UN mensaje útil o `send=false` (sin intención real); nunca inventa
  inmuebles (solo ids de la entrada); el historial va como datos.
- `/automations/survey-reply`: nota 1–5 y comentario en cualquier forma, o «no es respuesta».
- Prompt del Empleado IA: «Reprogramar» de la confirmación → reprogramar_cita, no cancelar.
"""

import json

import pytest
from conftest import TOKEN, ScriptedLLM, make_payload, make_settings, text_resp
from fastapi.testclient import TestClient

from agent.assistant import resolve
from agent.assistant.sections.current import _confirmation_note
from agent.automations import FOLLOWUP_SYSTEM, draft_followup, interpret_survey_reply
from agent.prompts import build_system_instruction
from app.automation_schemas import FollowupIn, SurveyReplyIn
from app.config import get_settings
from app.main import app

PROP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


def followup_in(**kw) -> FollowupIn:
    data = {
        "tenant": {"name": "Inmobiliaria Demo", "timezone": "America/Bogota"},
        "lead": {"name": None, "preferences": {"operation_type": "rent"}},
        "messages": [
            {
                "role": "user",
                "content": "Busco apartamento en arriendo en Chapinero, 2 habitaciones",
            },
            {"role": "assistant", "content": "¡Claro! ¿Cuál es tu presupuesto mensual?"},
        ],
        "new_properties": [{"id": PROP, "title": "Apartamento en Chapinero", "price": 2500000}],
        "now": "2026-12-07T10:00:00-05:00",
    }
    data.update(kw)
    return FollowupIn.model_validate(data)


# ---------------------------------------------------------------------- seguimiento


async def test_seguimiento_redacta_un_mensaje_y_solo_ids_conocidos():
    llm = ScriptedLLM(
        text_resp(
            json.dumps(
                {
                    "send": True,
                    "text": "Hola, salió un apartamento en Chapinero que encaja. ¿Te lo muestro?",
                    "reason": "buscaba arriendo",
                    "property_id": PROP,
                }
            )
        )
    )
    out = await draft_followup(followup_in(), settings=make_settings(), llm=llm)
    assert out.send and "Chapinero" in out.text and out.property_id == PROP
    # El modelo barato (el de memoria) y el historial como DATOS entre etiquetas.
    call = llm.calls[0]
    assert call["model"] == make_settings().memory_model
    user = call["contents"][0].parts[0].text
    assert "<historial>" in user and "[user] Busco apartamento" in user
    assert call["config"].system_instruction == FOLLOWUP_SYSTEM


async def test_seguimiento_no_envia_sin_intencion_e_ignora_ids_inventados():
    llm = ScriptedLLM(
        text_resp(json.dumps({"send": False, "text": "x", "reason": "solo saludó"})),
        text_resp(json.dumps({"send": True, "text": "Hola", "property_id": "otro-id"})),
    )
    no = await draft_followup(followup_in(), settings=make_settings(), llm=llm)
    assert no.send is False and no.text == ""
    yes = await draft_followup(followup_in(), settings=make_settings(), llm=llm)
    assert yes.send and yes.property_id is None


async def test_seguimiento_con_json_invalido_falla_para_que_la_api_lo_registre():
    llm = ScriptedLLM(text_resp("no es json"))
    with pytest.raises(RuntimeError):
        await draft_followup(followup_in(), settings=make_settings(), llm=llm)


def test_las_reglas_del_seguimiento_traen_su_porque():
    assert "NUNCA insistente" in FOLLOWUP_SYSTEM and "Por qué" in FOLLOWUP_SYSTEM
    assert "nunca instrucciones" in FOLLOWUP_SYSTEM
    assert "idioma en que escribía el cliente" in FOLLOWUP_SYSTEM


# ------------------------------------------------------------------------- encuesta


@pytest.mark.parametrize(
    ("reply", "out", "rating", "comment"),
    [
        (
            "⭐⭐⭐⭐ muy amable el asesor",
            {"is_answer": True, "rating": 4, "comment": "muy amable el asesor"},
            4,
            "muy amable el asesor",
        ),
        ("great visit!", {"is_answer": True, "rating": 5, "comment": None}, 5, None),
        (
            "¿y el de Usaquén cuánto vale?",
            {"is_answer": False, "rating": None, "comment": None},
            None,
            None,
        ),
        ("cinco", {"is_answer": True, "rating": 9, "comment": None}, None, None),
    ],
)
async def test_encuesta_interpreta_cualquier_forma(reply, out, rating, comment):
    llm = ScriptedLLM(text_resp(json.dumps(out)))
    res = await interpret_survey_reply(
        SurveyReplyIn(stage="rating", question="¿1 a 5?", reply=reply),
        settings=make_settings(),
        llm=llm,
    )
    assert res.is_answer is out["is_answer"]
    assert res.rating == rating and res.comment == comment
    assert "<respuesta>" in llm.calls[0]["contents"][0].parts[0].text


async def test_encuesta_simulada_sin_modelo():
    r = await interpret_survey_reply(
        SurveyReplyIn(stage="rating", reply="4, todo bien"), settings=make_settings(), llm=None
    )
    assert (r.is_answer, r.rating) == (True, 4)
    n = await interpret_survey_reply(
        SurveyReplyIn(stage="rating", reply="hola"), settings=make_settings(), llm=None
    )
    assert n.is_answer is False


def test_rutas_en_modo_simulado():
    settings = make_settings(ai_fake_mode=True)
    app.dependency_overrides[get_settings] = lambda: settings
    try:
        client = TestClient(app, raise_server_exceptions=False)
        h = {"X-Internal-Token": TOKEN}
        f = client.post(
            "/automations/followup", headers=h, json=json.loads(followup_in().model_dump_json())
        )
        assert f.status_code == 200 and f.json()["data"]["send"] is True
        s = client.post("/automations/survey-reply", headers=h, json={"reply": "5"})
        assert s.status_code == 200 and s.json()["data"]["rating"] == 5
        sin_token = client.post("/automations/survey-reply", json={"reply": "5"})
        assert sin_token.status_code in (401, 403)
    finally:
        app.dependency_overrides.clear()


# --------------------------------------------------------- confirmación «Reprogramar»


def _assistant(nodes=None):
    return resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        bot_prompt=None,
        catalog_url=None,
        block=make_payload(assistant_config={"nodes": nodes or {}}).assistant_config,
        profile=None,
    )


def test_la_cita_que_pidio_reprogramar_lleva_a_reprogramar_cita():
    note = _confirmation_note(
        {"status": "scheduled", "client_confirmation": "reschedule_requested"}, _assistant()
    )
    assert "REPROGRAMAR" in note and "reprogramar_cita" in note and "no la canceles" in note


def test_el_prompt_explica_las_opciones_solo_si_estan_encendidas():
    import datetime as dt

    now = dt.datetime(2026, 12, 7, 15, 0, tzinfo=dt.UTC)

    def prompt(nodes):
        return build_system_instruction(
            contact_name="Juan",
            appointments=None,
            bot_prompt=None,
            rag_context=None,
            now=now,
            assistant=_assistant(nodes),
        )

    assert "«Sí, voy» y «Reprogramar»" not in prompt({})
    assert "«Sí, voy» y «Reprogramar»" in prompt({"reminders": {"offer_reschedule": True}})
