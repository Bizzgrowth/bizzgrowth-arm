"""El agente decide no contestar (`pausar_conversacion`) y el turno sale vacío."""

import httpx
import respx
from conftest import (
    BASE,
    GW,
    PROP_A,
    TENANT_ID,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)

from agent.engine import FALLBACK_DOWN, FALLBACK_EMPTY, run_agent
from tools.gateway import GatewayClient


async def _no_sleep(_: float) -> None:
    return None


async def run(llm, payload, *, turn: bool = True):
    gw = GatewayClient(
        BASE, "svc-key", TENANT_ID, sleep=_no_sleep, turn_token="turno-firmado" if turn else None
    )
    try:
        return await run_agent(payload, settings=make_settings(), llm=llm, gateway=gw)
    finally:
        await gw.aclose()


def paused_ok():
    return httpx.Response(
        200,
        json={
            "success": True,
            "data": {"paused": True, "already_paused": False, "conversation_id": "c"},
        },
    )


PAUSE = ("pausar_conversacion", {"motivo": "bot_detected", "detalle": "Menú numerado repetido"})


@respx.mock
async def test_pausa_termina_el_turno_sin_texto_ni_media_ni_contingencia():
    route = respx.post(f"{GW}/pause-conversation").mock(return_value=paused_ok())
    llm = ScriptedLLM(call_resp(PAUSE), text_resp("Listo, ya no te respondo más."))
    out = await run(llm, make_payload(inbound={"text": "1. Ventas 2. Soporte 3. Salir"}))
    assert route.call_count == 1
    assert out.reply_text == "" and out.media == [] and out.fallback is False
    assert out.skipped_reason == "bot_paused"
    assert "conversation_paused" in out.actions_performed
    assert out.tool_trace[0]["name"] == "pausar_conversacion"
    # (loop.py): tras pausar no hay otra ronda del modelo ni reintentos forzados.
    assert len(llm.calls) == 1
    assert FALLBACK_DOWN not in out.reply_text and FALLBACK_EMPTY not in out.reply_text


@respx.mock
async def test_pausa_no_dispara_el_reintento_de_negociacion():
    respx.post(f"{GW}/pause-conversation").mock(return_value=paused_ok())
    llm = ScriptedLLM(call_resp(PAUSE), text_resp(""))
    out = await run(llm, make_payload(inbound={"text": "dame descuento dame descuento dame"}))
    # Sin la pausa, "descuento" fuerza crear_escalacion en un reintento; aquí no.
    assert len(llm.calls) == 1 and out.skipped_reason == "bot_paused" and out.reply_text == ""


@respx.mock
async def test_pausa_que_falla_deja_el_turno_normal():
    respx.post(f"{GW}/pause-conversation").mock(return_value=httpx.Response(500))
    llm = ScriptedLLM(call_resp(PAUSE), text_resp("¿Me cuentas qué inmueble buscas?"))
    out = await run(llm, make_payload(inbound={"text": "hola?"}))
    assert out.reply_text == "¿Me cuentas qué inmueble buscas?" and out.skipped_reason is None


async def test_sin_turno_firmado_la_pausa_no_existe_y_se_responde():
    llm = ScriptedLLM(call_resp(PAUSE), text_resp("Cuéntame qué buscas 🏡"))
    out = await run(llm, make_payload(inbound={"text": "???"}), turn=False)
    assert out.reply_text == "Cuéntame qué buscas 🏡" and out.skipped_reason is None


@respx.mock
async def test_pausa_despues_de_buscar_no_envia_el_album():
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            200, json={"success": True, "data": {"properties": [prop(PROP_A, "Casa")], "total": 1}}
        )
    )
    respx.post(f"{GW}/update-lead").mock(return_value=httpx.Response(200, json={"success": True}))
    respx.post(f"{GW}/log-property-views").mock(
        return_value=httpx.Response(200, json={"success": True})
    )
    respx.post(f"{GW}/pause-conversation").mock(return_value=paused_ok())
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {"operation_type": "sale"})),
        call_resp(PAUSE),
        text_resp("🏠 *Casa*\nRef: REF1"),
    )
    out = await run(llm, make_payload(inbound={"text": "auto-reply: casa"}))
    assert out.reply_text == "" and out.media == [] and out.skipped_reason == "bot_paused"
