"""«que no se le olvide responder»: `sin_respuesta` solo cuando de verdad no hay nada que
contestar (un «ok», «gracias» al final); ante una pregunta o un pedido la herramienta se rechaza
y el turno SIEMPRE responde, decida lo que decida el modelo."""

import pytest
from conftest import TENANT_ID, ScriptedLLM, call_resp, make_payload, make_settings, text_resp

from agent.engine import run_agent
from tools.gateway import GatewayClient
from tools.runtime.employee import NO_REPLY_QUESTION, asks_something

NO_REPLY = ("sin_respuesta", {"motivo": "Nada pendiente"})


async def _no_sleep(_: float) -> None:
    return None


async def run(llm, text: str):
    turn = "turno-firmado"  # noqa: S105 — credencial ficticia del turno
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID, sleep=_no_sleep, turn_token=turn)
    try:
        payload = make_payload(inbound={"text": text, "media_descriptions": []})
        return await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()


# Textos reales de los chats exportados (anonimizados) y variantes sin tildes ni signos.
PREGUNTAS = [
    "Tienes apto en cajica ?",
    "Puedo agendar cita",
    "que hay disponible",
    "De 3 necesito pero podemos ir a verlos\nY necesito 2 parqueaderos",
    "Precio de 3 habitaciones",
    "hola?",
    "asi estoy bien gracias me notificam antes?",
    "Es posible el domingo",
    "cuanto vale el 404",
    "me envias las fotos",
]
CIERRES = ["ok gracias 👍", "De una", "Listo, gracias!", "👍", "Perfecto", "Feliz día !"]


@pytest.mark.parametrize("texto", PREGUNTAS)
def test_detecta_preguntas_y_pedidos(texto):
    assert asks_something(texto), texto


@pytest.mark.parametrize("texto", CIERRES)
def test_un_cierre_no_es_pregunta(texto):
    assert not asks_something(texto), texto


@pytest.mark.parametrize("texto", ["Es posible el domingo", "Puedo agendar cita"])
async def test_ante_una_pregunta_sin_respuesta_se_rechaza_y_responde(texto):
    llm = ScriptedLLM(call_resp(NO_REPLY), text_resp("¡Claro! Te cuento 😊"))
    out = await run(llm, texto)
    assert out.skipped_reason is None and out.no_reply_reason is None
    assert out.reply_text == "¡Claro! Te cuento 😊"
    # El modelo vio el rechazo y redactó en la ronda siguiente.
    assert out.tool_trace[0]["name"] == "sin_respuesta"
    assert out.tool_trace[0]["success"] is False
    assert len(llm.calls) == 2
    assert NO_REPLY_QUESTION.startswith("El cliente pregunta o pide algo")


async def test_un_gracias_al_final_si_puede_quedar_sin_respuesta():
    llm = ScriptedLLM(call_resp(NO_REPLY), text_resp("¡Con gusto!"))
    out = await run(llm, "De una")
    assert out.skipped_reason == "no_reply" and out.reply_text == ""
