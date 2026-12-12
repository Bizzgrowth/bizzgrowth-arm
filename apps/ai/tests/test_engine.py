"""Bucle manual de tools del agente con un LLM simulado y un gateway simulado."""

import httpx
import pytest
import respx
from conftest import (
    GW,
    LEAD_ID,
    PROP_A,
    PROP_B,
    ScriptedLLM,
    call_resp,
    make_payload,
    make_settings,
    prop,
    text_resp,
)

from agent.engine import (
    FALLBACK_DOWN,
    FALLBACK_EMPTY,
    GeminiUnavailable,
    build_contents,
    compose_inbound,
    is_gemini_api_error,
    run_agent,
)
from app.schemas import MessageIn


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


def mock_search(*props):
    respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": list(props), "total": len(props)})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))


REPLY_2 = (
    "Estas opciones te pueden gustar:\n"
    "🏠 *Casa Norte*\n💰 $450.000.000 COP\nRef: REF1\n"
    "🏠 *Apto Sur*\n💰 $450.000.000 COP\nRef: REF2"
)


async def run(llm, payload=None, max_tool_rounds: int | None = None, **settings_kw):
    from tools.gateway import GatewayClient

    async def no_sleep(_):
        return None

    settings = make_settings(**settings_kw)
    gw = GatewayClient(
        "http://api.test", "svc-key", "11111111-1111-4111-8111-111111111111", sleep=no_sleep
    )
    # MAX_TOOL_ROUNDS es constante (app/constants.py): la prueba la cambia por parámetro.
    extra = {} if max_tool_rounds is None else {"max_tool_rounds": max_tool_rounds}
    try:
        return await run_agent(
            payload or make_payload(), settings=settings, llm=llm, gateway=gw, **extra
        )
    finally:
        await gw.aclose()


# ------------------------------------------------------------------ flujo principal


@respx.mock
async def test_busca_responde_y_arma_album_sin_caption():
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {"operation_type": "sale"}), tokens=(100, 20)),
        text_resp(REPLY_2, tokens=(150, 60)),
    )
    payload = make_payload(inbound={"text": "quiero comprar casa", "sender_name": "Juan"})
    out = await run(llm, payload)

    assert out.reply_text.count("🏠") == 2
    # sin álbum automático en el listado (auto_album = false por defecto).
    assert out.media == [] and out.context_update.media_sent == []
    assert out.usage.tokens_in == 250 and out.usage.tokens_out == 80
    assert out.usage.model == "gemini-3.1-flash-lite"
    assert out.context_update.shown_property_ids == [PROP_A, PROP_B]
    assert {s["id"] for s in out.context_update.shown_properties} == {PROP_A, PROP_B}
    assert out.context_update.shown_list.ids == [PROP_A, PROP_B]
    assert [t["name"] for t in out.tool_trace] == ["buscar_propiedades"]
    assert "media_queued" not in out.actions_performed and not out.escalated
    # La respuesta de la tool volvió al modelo en la segunda llamada
    second = llm.calls[1]["contents"]
    assert (
        second[-1].role == "user"
        and second[-1].parts[0].function_response.name == "buscar_propiedades"
    )
    assert second[-2].role == "model"


@respx.mock
async def test_listado_nunca_lleva_fotos_ni_con_album_automatico():
    """Un listado de 2+ inmuebles no lleva fotos, aunque `auto_album` esté encendido."""
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp(REPLY_2))
    payload = make_payload(
        inbound={"text": "ver opciones"},
        context={"media_sent": [f"{PROP_A}:i:abc"], "shown_property_ids": [PROP_A]},
        assistant_config={"nodes": {"search": {"auto_album": True}}},
    )
    out = await run(llm, payload)
    assert out.media == []
    # Lo enviado lo registra la API por archivo; la IA lo conserva tal cual.
    assert out.context_update.media_sent == [f"{PROP_A}:i:abc"]
    assert out.context_update.shown_property_ids == [PROP_A, PROP_B]


@respx.mock
async def test_ficha_ya_con_fotos_enviadas_no_las_repite_sola():
    """Si ya le llegó un tramo de esa propiedad, «más» lo pide el cliente (enviar_media)."""
    mock_search(prop(PROP_A, "Casa Norte", "REF1"))
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {})), text_resp("🏠 *Casa Norte*\nRef: REF1")
    )
    payload = make_payload(
        inbound={"text": "cuéntame más de la casa norte"},
        context={"media_sent": [f"{PROP_A}:i:abc"], "shown_property_ids": [PROP_A]},
    )
    out = await run(llm, payload)
    assert out.media == []


@respx.mock
async def test_maximo_tres_propiedades_por_respuesta():
    ps = [
        prop(f"{i}" * 8 + "-0000-4000-8000-000000000000", f"Casa {i}", f"R{i}") for i in range(1, 6)
    ]
    mock_search(*ps)
    reply = "Opciones:\n" + "\n".join(f"🏠 *Casa {i}*\nRef: R{i}" for i in range(1, 6))
    llm = ScriptedLLM(call_resp(("buscar_propiedades", {})), text_resp(reply))
    out = await run(llm, make_payload(inbound={"text": "busco casa"}))
    assert out.reply_text.count("🏠") == 3 and "Casa 4" not in out.reply_text
    assert len(out.media) <= 3 and len(out.context_update.shown_property_ids) <= 3


@respx.mock
async def test_enviar_media_video_explicito():
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {})),
        call_resp(("enviar_media", {"property_id": PROP_A, "media_type": "video"})),
        text_resp("🏠 *Casa Norte* te dejo el video"),
    )
    out = await run(llm, make_payload(inbound={"text": "mándame el video de la casa norte"}))
    kinds = {(m.property_id, m.type) for m in out.media}
    # solo lo que pidió (el video); sin álbum automático de fotos.
    assert kinds == {(PROP_A, "video")}
    # lo enviado lo registra la API (por archivo), no la IA.
    assert out.context_update.media_sent == []


async def test_bot_pausado_no_ejecuta_nada():
    llm = ScriptedLLM()
    payload = make_payload(conversation={"id": None, "bot_paused": True, "messages": []})
    out = await run(llm, payload)
    assert out.reply_text == "" and out.skipped_reason == "bot_paused" and llm.calls == []


@respx.mock
async def test_escalacion_marca_escalated():
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"escalation_id": "e1", "ticket_number": 3}}
        )
    )
    llm = ScriptedLLM(
        call_resp(("crear_escalacion", {"reason": "user_request", "reason_detail": "pide humano"})),
        text_resp("Claro, un asesor te contactará en breve 😊"),
    )
    out = await run(llm, make_payload(inbound={"text": "quiero hablar con una persona"}))
    assert out.escalated is True and "escalation_created" in out.actions_performed


# --------------------------------------------------------- límites y recuperación


async def test_rondas_agotadas_hace_llamada_final_sin_tools():
    llm = ScriptedLLM(
        call_resp(("consultar_disponibilidad", {})),
        call_resp(("consultar_disponibilidad", {"property_id": ""})),
        text_resp("Dime qué día te queda bien"),
    )
    out = await run(llm, make_payload(inbound={"text": "hola"}), max_tool_rounds=2)
    assert out.reply_text == "Dime qué día te queda bien"
    assert len(llm.calls) == 3
    assert llm.calls[2]["config"].tools is None  # sin tools en la llamada final
    assert llm.calls[0]["config"].tools


async def test_gemini_caido_fail_fast_con_mensaje_de_servicio():
    class Boom(Exception):
        code = 429

    llm = ScriptedLLM(Boom("429 RESOURCE_EXHAUSTED"))
    out = await run(llm, make_payload(inbound={"text": "busco apartamento para comprar"}))
    assert out.reply_text == FALLBACK_DOWN and out.fallback is True
    assert len(llm.calls) == 1  # sin reintentos
    assert out.skipped_reason == "model_unavailable"


async def test_respuesta_vacia_usa_fallback_generico():
    llm = ScriptedLLM(text_resp(""), text_resp(""))
    out = await run(llm, make_payload(inbound={"text": "hola"}))
    assert out.reply_text == FALLBACK_EMPTY and not out.fallback


async def test_error_inesperado_del_modelo_no_rompe():
    llm = ScriptedLLM(ValueError("raro"), text_resp(""))
    out = await run(llm, make_payload(inbound={"text": "hola"}))
    assert out.reply_text == FALLBACK_EMPTY


@respx.mock
async def test_reintento_forzado_si_pidio_busqueda_y_no_llamo_tools():
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        text_resp("¡Hola! ¿En qué te ayudo?"),
        call_resp(("buscar_propiedades", {})),
        text_resp(REPLY_2),
    )
    out = await run(llm, make_payload(inbound={"text": "busco apartamento"}))
    assert out.reply_text.count("🏠") == 2
    forced = llm.calls[1]["config"].tool_config.function_calling_config
    assert forced.mode == "ANY"
    assert forced.allowed_function_names == ["buscar_propiedades", "actualizar_lead"]
    assert llm.calls[2]["config"].tool_config is None  # solo la primera ronda va forzada
    assert "NO saludes de nuevo" in llm.calls[1]["config"].system_instruction


@respx.mock
async def test_reintento_forzado_de_negociacion_escala():
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"escalation_id": "e", "ticket_number": 1}}
        )
    )
    llm = ScriptedLLM(
        text_resp("Podemos dejarlo en 400 millones"),  # mal: negocia
        call_resp(("crear_escalacion", {"reason": "negotiation"})),
        text_resp("Un asesor te contactará en breve para hablar del precio"),
    )
    out = await run(llm, make_payload(inbound={"text": "¿me haces un descuento?"}))
    assert out.escalated and "400 millones" not in out.reply_text
    assert llm.calls[1]["config"].tool_config.function_calling_config.allowed_function_names == [
        "crear_escalacion"
    ]


@respx.mock
async def test_reintento_anti_alucinacion_de_cita():
    respx.post(f"{GW}/get-free-slots").mock(
        return_value=ok({"requires_approval": False, "slots": []})
    )
    llm = ScriptedLLM(
        text_resp("Ya estamos esperando al dueño"),
        call_resp(("consultar_disponibilidad", {"property_id": PROP_A})),
        text_resp("¿Qué día te queda bien para la visita?"),
    )
    out = await run(
        llm, make_payload(inbound={"text": "¿cuándo puedo ver la casa? quiero agendar una visita"})
    )
    assert out.reply_text.startswith("¿Qué día")
    assert "ANTI-ALUCINACION" in llm.calls[1]["config"].system_instruction


async def test_no_hay_reintento_de_cita_si_ya_existe_cita_real():
    llm = ScriptedLLM(text_resp("Tu cita sigue en pie para mañana 10 am"))
    payload = make_payload(
        inbound={"text": "¿sigue mi cita?"},
        appointments=[
            {"id": "a1", "scheduled_at": "2026-11-07T10:00:00-05:00", "status": "confirmed"}
        ],
    )
    out = await run(llm, payload)
    assert len(llm.calls) == 1 and "sigue en pie" in out.reply_text


async def test_respuesta_de_codigo_se_reintenta_anti_codigo():
    llm = ScriptedLLM(
        text_resp("```python\nbuscar_propiedades()\n```"),
        text_resp("Cuéntame qué zona prefieres"),
    )
    out = await run(llm, make_payload(inbound={"text": "hola"}))
    assert out.reply_text == "Cuéntame qué zona prefieres"
    assert "generaste código" in llm.calls[1]["config"].system_instruction


@respx.mock
async def test_fallo_del_gateway_se_entrega_al_modelo_sin_romper():
    respx.post(f"{GW}/search-properties").mock(
        return_value=httpx.Response(400, json={"success": False, "error": "bad"})
    )
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {})), text_resp("Cuéntame un poco más de lo que buscas")
    )
    out = await run(llm, make_payload(inbound={"text": "hola"}))
    assert out.reply_text and out.tool_trace[0]["success"] is False and out.media == []


# ------------------------------------------------------------ historial y contexto


def msgs(*pairs):
    return [MessageIn(role=r, content=c) for r, c in pairs]


def test_contents_alterna_roles_y_descarta_modelo_inicial():
    contents = build_contents(
        msgs(
            ("assistant", "Hola, soy el bot"),
            ("user", "hola"),
            ("user", "busco casa"),
            ("assistant", "¿zona?"),
        ),
        "norte",
        12,
    )
    assert [c.role for c in contents] == ["user", "model", "user"]
    assert contents[0].parts[0].text == "hola\nbusco casa"
    assert contents[-1].parts[0].text == "norte"


def test_contents_no_duplica_el_mensaje_entrante():
    contents = build_contents(msgs(("assistant", "hola"), ("user", "busco casa")), "busco casa", 12)
    assert [c.role for c in contents] == ["user"]
    assert contents[0].parts[0].text == "busco casa"


def test_contents_respeta_limite_y_trunca():
    history = msgs(*[("user" if i % 2 == 0 else "assistant", f"m{i}") for i in range(30)])
    contents = build_contents(history, "ahora", 4)
    assert sum(len(c.parts[0].text.split("\n")) for c in contents) <= 5
    long = build_contents(msgs(("assistant", "x"), ("user", "y" * 5000)), "z", 12)
    # Cada mensaje se recorta a HISTORY_MESSAGE_MAX_CHARS (1500 por defecto) + " […]".
    assert len(long[0].parts[0].text) <= 1500 + len(" […]") + 2


def test_contents_ignora_system_y_vacios():
    contents = build_contents(msgs(("system", "nota"), ("user", "   "), ("user", "hola")), "q", 12)
    assert contents[0].parts[0].text == "hola\nq"


def test_compose_inbound_incluye_descripciones_de_media():
    text = compose_inbound("mira esto", ["foto de una casa azul"])
    assert "mira esto" in text and "foto de una casa azul" in text
    assert "foto de una casa azul" in compose_inbound("", ["foto de una casa azul"])


async def test_historial_y_contexto_llegan_al_modelo():
    llm = ScriptedLLM(text_resp("Claro, te cuento más de esa 😊"))
    payload = make_payload(
        inbound={"text": "me gusta la segunda", "sender_name": "Juan"},
        conversation={
            "id": None,
            "messages": [
                {"role": "assistant", "content": "mira estas"},
                {"role": "user", "content": "ok"},
            ],
        },
        context={
            "shown_property_ids": [PROP_A],
            "shown_properties": [{"id": PROP_A, "title": "Casa Norte", "price": 450000000}],
        },
        rag_context="Horario: lunes a viernes",
    )
    out = await run(llm, payload)
    call = llm.calls[0]
    system = call["config"].system_instruction
    assert "Casa Norte" in system and PROP_A in system and "Horario: lunes a viernes" in system
    assert "Eres Urba" in system and "https://app.test/p/demo/propiedades" in system
    # nunca 0 con Gemini 3; sin configuración, la creatividad por defecto (3) → 0.8.
    assert call["config"].temperature == 0.8
    assert out.context_update.shown_property_ids == [PROP_A]  # se conserva lo anterior


async def test_el_agente_es_sin_estado_entre_peticiones():
    llm = ScriptedLLM(text_resp("uno"), text_resp("dos"))
    p1 = make_payload(inbound={"text": "hola"})
    await run(llm, p1)
    await run(llm, make_payload(inbound={"text": "hola de nuevo"}))
    # La segunda petición solo contiene su propio mensaje (nada acumulado en memoria)
    assert len(llm.calls[1]["contents"]) == 1


# ------------------------------------------- Propiedades que dejaron de estar activas


async def test_propiedad_mostrada_no_disponible_se_marca_en_el_prompt():
    llm = ScriptedLLM(text_resp("Esa ya no está disponible, ¿buscamos similares?"))
    payload = make_payload(
        inbound={"text": "¿y la casa norte sigue?"},
        context={
            "shown_property_ids": [PROP_A, PROP_B],
            "shown_properties": [
                {"id": PROP_A, "title": "Casa Norte", "price": 450000000, "available": False},
                {"id": PROP_B, "title": "Apto Sur", "price": 300000000, "available": True},
            ],
        },
    )
    out = await run(llm, payload)
    system = llm.calls[0]["config"].system_instruction
    assert "Casa Norte | $450,000,000" in system and "YA NO DISPONIBLE" in system
    assert "YA NO DISPONIBLES" in system and f"- Ref: {PROP_A} — Casa Norte" in system
    assert f"- Ref: {PROP_B}" not in system  # la disponible no entra en la lista de retiradas
    # Sin fotos de la no disponible y el contexto se conserva (la API recalcula `available`).
    assert out.media == []
    assert out.context_update.shown_property_ids == [PROP_A, PROP_B]


async def test_propiedad_reservada_se_dice_reservada_y_no_se_ofrece():
    """La reservada no está disponible (sin fotos ni citas) y la IA sabe que está reservada."""
    llm = ScriptedLLM(text_resp("La casa norte está reservada, ¿buscamos similares?"))
    payload = make_payload(
        inbound={"text": "¿y la casa norte?"},
        context={
            "shown_property_ids": [PROP_A, PROP_B],
            "shown_properties": [
                {
                    "id": PROP_A,
                    "title": "Casa Norte",
                    "price": 450000000,
                    "available": False,
                    "status": "reserved",
                },
                {"id": PROP_B, "title": "Apto Sur", "price": 300000000, "available": True},
            ],
            "unavailable_property_ids": [PROP_A],
        },
    )
    out = await run(llm, payload)
    system = llm.calls[0]["config"].system_instruction
    assert "Casa Norte | $450,000,000" in system and "| RESERVADA" in system
    assert "RESERVADAS:" in system and f"- Ref: {PROP_A} — Casa Norte" in system
    # No se cuenta como vendida/retirada ni entra la disponible en la lista.
    assert "YA NO DISPONIBLES" not in system and f"- Ref: {PROP_B}" not in system
    assert out.media == []


async def test_unavailable_property_ids_solo_tambien_cuenta_y_bloquea_la_cita():
    llm = ScriptedLLM(
        call_resp(
            (
                "solicitar_cita",
                {"scheduled_at": "2026-12-07T10:00:00-05:00", "property_id": PROP_A},
            )
        ),
        text_resp("Lo siento, esa propiedad ya no está disponible."),
    )
    payload = make_payload(
        inbound={"text": "quiero visitar la casa norte"},
        context={
            "shown_property_ids": [PROP_A],
            "shown_properties": [{"id": PROP_A, "title": "Casa Norte"}],
            "unavailable_property_ids": [PROP_A],
        },
    )
    with respx.mock(assert_all_called=False) as mock:
        create = mock.post(f"{GW}/create-appointment")
        out = await run(llm, payload)
    assert not create.called
    assert "appointment_created" not in out.actions_performed
    assert "YA NO DISPONIBLE" in llm.calls[0]["config"].system_instruction


def test_payload_sin_campos_nuevos_sigue_valido():
    """Compatibilidad: una API anterior (sin `available`/`unavailable_property_ids`) funciona."""
    p = make_payload(context={"shown_property_ids": [PROP_A], "media_sent": []})
    assert p.context.unavailable_property_ids == []
    assert make_payload(appointments=[{"id": "x"}]).appointments[0].property_available is None


# ---------------------------------------------------------------------- utilidades


@pytest.mark.parametrize(
    ("code", "msg", "expected"),
    [
        (403, "PERMISSION_DENIED", True),
        (429, "quota", True),
        (503, "unavailable", True),
        (401, "x", True),
        (None, "PERMISSION_DENIED sin code", True),
        (None, "respuesta vacía normal", False),
        (400, "bad request", False),
    ],
)
def test_is_gemini_api_error(code, msg, expected):
    class E(Exception):
        pass

    exc = E(msg)
    exc.code = code  # type: ignore[attr-defined]
    assert is_gemini_api_error(exc) is expected


def test_geminiunavailable_es_excepcion():
    assert issubclass(GeminiUnavailable, Exception)


def test_enlace_de_la_ficha_web_dice_que_inmueble_es():
    pid = "7706ee36-daf1-47b4-aa06-502f26ce636a"
    text = compose_inbound(
        f"Hola, me interesa este inmueble https://arm.example.com/p/horizonte/propiedades/{pid}", []
    )
    assert f"id: {pid}" in text and "ver_propiedad" in text
    assert "ver_propiedad" not in compose_inbound("hola, busco apartamento", [])
