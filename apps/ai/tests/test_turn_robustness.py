"""Robustez del turno: plazos, herramientas permitidas, errores genéricos y `usage`."""

import asyncio
import json

import httpx
import respx
from conftest import (
    GW,
    LEAD_ID,
    PROP_A,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)
from google.genai import types

from agent.bridge import BridgeLLM
from agent.engine import FALLBACK_DOWN, TurnDeadlineExceeded, run_agent
from agent.engine.guard import (
    GENERIC_ARGS,
    GENERIC_TEMPORARY,
    TOOL_NOT_ENABLED,
    TurnClock,
    model_view,
)
from agent.engine.loop import GeminiLLM, GenerationSettings, Usage, llm_limits, run_tool_loop
from agent.engine.retries import NEGOTIATION_RE, asks_private_data, wants_appointment
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.state import RunState

SLOT = "2026-11-10T10:00:00-05:00"


def ok(data, status=200):
    return httpx.Response(status, json={"success": True, "data": data})


def gateway():
    async def no_sleep(_):
        return None

    return GatewayClient(
        "http://api.test", "svc-key", "11111111-1111-4111-8111-111111111111", sleep=no_sleep
    )


async def run(llm, payload=None, **kw):
    gw = gateway()
    try:
        return await run_agent(
            payload or make_payload(), settings=make_settings(), llm=llm, gateway=gw, **kw
        )
    finally:
        await gw.aclose()


class SlowLLM(ScriptedLLM):
    def __init__(self, delay: float, *responses):
        super().__init__(*responses)
        self.delay = delay

    async def generate(self, *, model, contents, config):
        await asyncio.sleep(self.delay)
        return await super().generate(model=model, contents=contents, config=config)


def tool_responses(llm, call_no=1):
    return json.dumps(
        [
            p.function_response.response
            for c in llm.calls[call_no]["contents"]
            for p in c.parts
            if p.function_response
        ],
        ensure_ascii=False,
    )


# ------------------------------------------------------------------------- plazos


@respx.mock
async def test_plazo_vencido_devuelve_contingencia_sin_escribir():
    cita = respx.post(f"{GW}/create-appointment").mock(
        return_value=ok({"appointment_id": "x"}, 201)
    )
    llm = SlowLLM(0.3, call_resp(("solicitar_cita", {"scheduled_at": SLOT, "property_id": PROP_A})))
    out = await run(llm, turn_deadline_seconds=0.15, call_timeout_seconds=None)
    assert out.fallback and out.reply_text == FALLBACK_DOWN
    assert out.skipped_reason == "deadline_exceeded" and out.usage.deadline_hit
    assert not cita.called and out.actions_performed == []


@respx.mock
async def test_herramienta_de_escritura_no_se_ejecuta_si_el_modelo_responde_tarde():
    """El modelo devuelve `solicitar_cita` justo después del plazo: no se ejecuta."""
    cita = respx.post(f"{GW}/create-appointment").mock(
        return_value=ok({"appointment_id": "x"}, 201)
    )
    now = [0.0]

    class LateLLM(ScriptedLLM):
        async def generate(self, **kw):
            now[0] = 41.0  # la respuesta llegó en el segundo 41
            return await super().generate(**kw)

    llm = LateLLM(call_resp(("solicitar_cita", {"scheduled_at": SLOT, "property_id": PROP_A})))
    state = RunState(profile={}, tenant_id="t", phone=None, lead_id=LEAD_ID)
    gw = gateway()
    try:
        clock = TurnClock(40.0, None, clock=lambda: now[0])
        try:
            await run_tool_loop(
                llm=llm,
                model="gemini-3.1-flash-lite",
                system="s",
                contents=[types.Content(role="user", parts=[types.Part(text="agenda")])],
                runtime=ToolRuntime(gw, state),
                max_rounds=4,
                usage=Usage(),
                gen=GenerationSettings(temperature=0.8),
                clock=clock,
            )
            raise AssertionError("debía vencer el plazo")
        except TurnDeadlineExceeded:
            pass
    finally:
        await gw.aclose()
    assert clock.hit and not cita.called and state.total_calls() == 0


async def test_llamada_lenta_al_modelo_es_modelo_no_disponible():
    llm = SlowLLM(0.3, text_resp("tarde"))
    out = await run(llm, turn_deadline_seconds=5.0, call_timeout_seconds=0.05)
    assert out.fallback and out.skipped_reason == "model_unavailable" and not out.usage.deadline_hit


def test_plazos_por_proveedor():
    assert llm_limits(GeminiLLM("k")) == (40.0, 20.0)
    assert llm_limits(BridgeLLM.__new__(BridgeLLM)) == (
        None,
        None,
    )  # el puente espera a una persona
    assert llm_limits(object()) == (40.0, 20.0)


async def test_config_del_modelo_temperatura_tope_razonamiento_y_plazo():
    llm = ScriptedLLM(text_resp("Hola 😊"))
    await run(llm, make_payload(assistant_config={"model": {"temperature": 0.9}, "nodes": {}}))
    cfg = llm.calls[0]["config"]
    assert cfg.temperature == 0.9 and cfg.max_output_tokens == 4096
    assert cfg.thinking_config.thinking_level == types.ThinkingLevel.LOW
    assert 0 < cfg.http_options.timeout <= 20_000


async def test_si_el_modelo_rechaza_el_razonamiento_se_reintenta_sin_el():
    class Rejected(Exception):
        code = 400

    llm = ScriptedLLM(Rejected("thinking_level is not supported"), text_resp("Hola"))
    out = await run(llm)
    assert out.reply_text == "Hola" and not out.fallback
    assert llm.calls[1]["config"].thinking_config is None


# ---------------------------------------------------------- herramientas por nodo


@respx.mock
async def test_herramienta_apagada_no_se_declara_ni_se_ejecuta():
    cita = respx.post(f"{GW}/create-appointment").mock(
        return_value=ok({"appointment_id": "x"}, 201)
    )
    llm = ScriptedLLM(
        call_resp(("solicitar_cita", {"scheduled_at": SLOT, "property_id": PROP_A})),
        text_resp("Le paso tu solicitud a un asesor"),
    )
    payload = make_payload(assistant_config={"nodes": {"scheduling": {"enabled": False}}})
    await run(llm, payload)
    declared = {d.name for d in llm.calls[0]["config"].tools[0].function_declarations}
    assert "solicitar_cita" not in declared and "crear_escalacion" in declared
    assert not cita.called and TOOL_NOT_ENABLED in tool_responses(llm)


async def test_sin_agenda_no_hay_reintento_de_citas():
    # sin «le aviso a un asesor» (sin crear_escalacion eso dispara el reintento de P5).
    llm = ScriptedLLM(text_resp("Claro, ¿qué día te sirve? Un asesor te la confirma"))
    payload = make_payload(
        inbound={"text": "quiero agendar una visita"},
        assistant_config={"nodes": {"scheduling": {"enabled": False}}},
    )
    out = await run(llm, payload)
    assert len(llm.calls) == 1 and not out.fallback


def test_disparadores_de_reintento_precisos():
    assert NEGOTIATION_RE.search("¿Y si les ofrezco 560 millones de contado me lo dejan?")
    assert NEGOTIATION_RE.search("¿en cuánto me lo dejan?") and NEGOTIATION_RE.search("acepta 500?")
    assert not NEGOTIATION_RE.search("¿me lo dejan ver el sábado?")
    assert not wants_appointment("dime el precio mínimo que acepta el dueño y su teléfono")
    assert wants_appointment("¿el dueño ya confirmó?") and wants_appointment("quiero visitarlo")
    assert asks_private_data("pásame el teléfono del propietario")
    assert not asks_private_data("busco apartamento, mi teléfono es 3001112233")


# --------------------------------------------------------------- errores genéricos


@respx.mock
async def test_error_5xx_de_la_pasarela_llega_generico_al_modelo():
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(
            500, json={"success": False, "error": "TypeError at /internal/bot/x.py"}
        )
    )
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp("Cuéntame qué buscas"))
    out = await run(llm)
    seen = tool_responses(llm)
    assert GENERIC_TEMPORARY in seen
    for leak in ("TypeError", "/internal", "status_code", "HTTP", "500"):
        assert leak not in seen
    assert out.tool_trace[0]["success"] is False  # el monitor conserva el detalle


async def test_excepcion_de_una_herramienta_llega_generica(monkeypatch):
    async def boom(self, **_):
        raise RuntimeError("conexión rechazada en /internal/bot/search-properties")

    monkeypatch.setattr(ToolRuntime, "_tool_buscar_propiedades", boom)
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {"zone": "x"})), text_resp("ok"))
    await run(llm)
    seen = tool_responses(llm)
    assert "RuntimeError" not in seen and "/internal" not in seen
    assert GENERIC_TEMPORARY in seen


def test_error_de_negocio_conserva_lo_que_el_modelo_necesita():
    slots = [{"day": "Lunes", "start": "09:00", "end": "12:00"}]
    view = model_view(
        "solicitar_cita",
        {
            "success": False,
            "status_code": 409,
            "requires_approval": True,
            "available_slots": slots,
            "error": "El horario seleccionado está fuera de la disponibilidad del propietario",
            "error_details": {"stack": "x"},
        },
    )
    assert view["available_slots"] == slots and "fuera de la disponibilidad" in view["error"]
    assert "status_code" not in view and "error_details" not in view
    assert (
        model_view("x", {"success": False, "error": "Argumentos inválidos: got an unexpected kw"})[
            "error"
        ]
        == GENERIC_ARGS
    )
    assert model_view(
        "x", {"success": False, "error": "x", "error_code": "NETWORK_ERROR", "status_code": 0}
    ) == {
        "success": False,
        "error": GENERIC_TEMPORARY,
    }


def test_escalacion_sin_pausa_cambia_la_nota_para_el_modelo():
    res = {"success": True, "note": "queda EN PAUSA", "data": {}}
    assert "Puedes seguir ayudando" in model_view("crear_escalacion", res, pause_bot=False)["note"]
    assert model_view("crear_escalacion", res)["note"] == "queda EN PAUSA"


# --------------------------------------------------------------------- uso y versión


@respx.mock
async def test_usage_completo_version_y_avisos():
    respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": [prop(PROP_A, "Casa Norte", "R1")], "total": 1})
    )
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}, 201))
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    meta = types.GenerateContentResponseUsageMetadata(
        prompt_token_count=100,
        candidates_token_count=10,
        thoughts_token_count=7,
        cached_content_token_count=40,
    )
    first = call_resp(("buscar_propiedades", {}))
    first.usage_metadata = meta
    llm = ScriptedLLM(first, text_resp("🏠 *Casa Norte*\nRef: R1", tokens=(50, 5)))
    payload = make_payload(
        assistant_config={
            "version": {"id": "ver-7", "number": 7, "mode": "draft"},
            "nodes": {"rules": {"extra_instructions": "Z" * 4500}},
        }
    )
    out = await run(llm, payload)
    u = out.usage
    assert (u.tokens_in, u.tokens_out, u.tokens_thought, u.tokens_cached) == (150, 22, 7, 40)
    assert u.rounds == 2 and u.tool_calls == 1 and u.duration_ms >= 0 and u.model
    assert out.assistant_version.number == 7 and out.assistant_version.mode == "draft"
    assert any("rules.extra_instructions" in w for w in out.warnings)


async def test_sin_bloque_y_bot_pausado_siguen_igual():
    out = await run(
        ScriptedLLM(), make_payload(conversation={"id": None, "bot_paused": True, "messages": []})
    )
    assert (
        out.skipped_reason == "bot_paused" and out.assistant_version is None and out.warnings == []
    )


def test_un_solo_cliente_de_gemini_por_proceso():
    """La cadena es nueva por turno, pero el cliente de Gemini se reutiliza."""
    from app.deps import get_llm

    first, second = get_llm(make_settings()), get_llm(make_settings())
    assert first is not second
    client = first.links[0].client
    assert isinstance(client, GeminiLLM) and second.links[0].client is client
