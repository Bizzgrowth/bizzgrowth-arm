"""Revisión de la respuesta antes de salir.

Detectores puros (`agent/engine/answer_checks.py`) y su reintento forzado en el motor, más las
reglas del prompt que los acompañan. Textos de ejemplo de conversaciones de prueba.
"""

import httpx
import respx
from conftest import GW, PROP_A, PROP_B, ScriptedLLM, call_resp, make_payload, prop, text_resp
from test_engine import mock_search, ok, run
from test_menus import MENUS
from test_vendedor import _prompt

from agent.assistant.sections.menus import menus_section
from agent.engine.answer_checks import (
    claims_escalation,
    hollow_reply,
    invented_places,
    wants_human,
)
from app.menus_schemas import MenusIn, QuickRepliesOut, QuickReplyOptionOut
from tools.state import RunState


def _state(*props: dict, shown: list[dict] | None = None) -> RunState:
    s = RunState(tenant_id="t", phone="573000000000")
    for p in props:
        s.properties_seen[p["id"]] = p
    s.shown_properties = shown or []
    return s


# ------------------------------------------------------------------ P5 escalación


def test_afirmar_que_escalo_se_detecta_y_ofrecer_no():
    # y (flash-lite): lo dijo y no llamó la herramienta.
    assert claims_escalation("Ya escalé tu solicitud para que un asesor se comunique contigo.")
    assert claims_escalation("Ya mismo estoy escalando tu caso con el equipo 🙏")
    assert claims_escalation("Listo, ya le avisé al equipo.")
    assert claims_escalation("Un asesor se comunicará contigo el lunes a partir de las 8 a. m.")
    # Ofertas, preguntas o condicionales: no afirman nada.
    assert not claims_escalation("Si quieres, un asesor te acompaña con el banco.")
    assert not claims_escalation("¿Quieres que un asesor te contacte?")
    assert not claims_escalation("Te cuento que el 305 vale $342.000.000.")


def test_tras_las_herramientas_de_citas_avisar_al_asesor_es_cierto():
    # Solicitar, mover o «no asisto» (eval nuevo-29) ya avisan al asesor: no es escalar.
    text = "Listo, quedó solicitada. Un asesor te contactará para confirmar la visita."
    assert claims_escalation(text)
    assert not claims_escalation(text, {"solicitar_cita"})
    assert not claims_escalation("Ya le avisé al asesor.", {"confirmar_asistencia"})


def test_pide_una_persona_o_reclama():
    assert wants_human("quiero hablar con una persona real por favor, no con un bot")
    assert wants_human("pásame con un asesor")
    assert wants_human("llevo 3 dias esperando que me llamen. pésimo servicio la verdad")
    assert not wants_human("cuánto vale el 406?")
    assert not wants_human("me das el número del dueño?")


@respx.mock
async def test_dice_ya_escale_sin_herramienta_reintenta_forzando_la_escalacion():
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"escalation_id": "e", "ticket_number": 7}}
        )
    )
    llm = ScriptedLLM(
        text_resp("Ya escalé tu solicitud para que un asesor se comunique contigo."),
        call_resp(("crear_escalacion", {"reason": "user_request"})),
        text_resp("Listo, un asesor te escribe el lunes desde las 8 a. m."),
    )
    out = await run(llm, make_payload(inbound={"text": "necesito que alguien me ayude"}))
    assert out.escalated
    assert "escalation_created" in out.actions_performed
    cfg = llm.calls[1]["config"]
    assert cfg.tool_config.function_calling_config.allowed_function_names == ["crear_escalacion"]
    assert "ANTI-ALUCINACIÓN DE ESCALACIÓN" in cfg.system_instruction


@respx.mock
async def test_pide_una_persona_y_no_escala_reintenta():
    respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"escalation_id": "e", "ticket_number": 8}}
        )
    )
    llm = ScriptedLLM(
        text_resp("¡Claro! Cuéntame qué buscas y te ayudo 😊"),
        call_resp(("crear_escalacion", {"reason": "user_request"})),
        text_resp("Ya te paso con un asesor; te escribe en un momento."),
    )
    out = await run(llm, make_payload(inbound={"text": "quiero hablar con una persona real"}))
    assert out.escalated and len(llm.calls) == 3


async def test_si_ya_escalo_no_hay_reintento():
    llm = ScriptedLLM(text_resp("Te cuento que el 406 vale $425.000.000 😊"))
    out = await run(llm, make_payload(inbound={"text": "cuánto vale el 406?"}))
    assert len(llm.calls) == 1 and not out.escalated


# ------------------------------------------------------------------ P1 respuesta vacía


def test_habla_de_opciones_que_no_escribio():
    # «¿Cuál de estas opciones te llama la atención? 😊» sin ninguna (y sin menú).
    s = _state()
    assert hollow_reply("¿Cuál de estas opciones te llama la atención? 😊", s, None, "hola")
    # «tengo estos espacios:» y nada.
    assert hollow_reply("Para el lunes tengo estos espacios:", s, None, "el lunes")


def test_con_el_listado_escrito_o_el_menu_de_cupos_no_es_vacia():
    s = _state()
    listado = "Tengo estas opciones:\n1. *Apto 101* — $315.000.000\n2. *Apto 305* — $342.000.000"
    assert hollow_reply(listado, s, None, "2 habitaciones") is None
    cupos = QuickRepliesOut(
        menu="offer_slots",
        options=[
            QuickReplyOptionOut(id="menu:slot:2026-12-07T09:00:00-05:00", title="Lun 7 dic, 9:00"),
            QuickReplyOptionOut(id="menu:slot:2026-12-07T10:00:00-05:00", title="Lun 7 dic, 10:00"),
        ],
    )
    assert hollow_reply("Para el lunes tengo estos espacios:", s, cupos, "el lunes") is None


def test_pidio_el_precio_y_no_vino_ninguna_cifra():
    # «cuanto vale?» del 204 → «¿Te gustaría que revisemos si hay espacios…?» + menú.
    s = _state(shown=[{"id": PROP_A, "title": "Apartamento 204", "price": 389_000_000}])
    hueca = "¿Te gustaría que revisemos si hay espacios para visitarlo? 😊"
    assert hollow_reply(hueca, s, None, "cuanto vale?") == "no dio el dato que pidió"
    assert (
        hollow_reply("Vale $389.000.000 😊 ¿lo vemos el sábado?", s, None, "cuanto vale?") is None
    )
    assert hollow_reply("Tiene dos parqueaderos.", s, None, "cuantos parqueaderos?") is None
    # Sin inmueble conocido, preguntar cuál es lo correcto.
    assert hollow_reply("¿De cuál apartamento me hablas?", _state(), None, "cuanto vale?") is None
    # La administración que la ficha no trae no se fuerza.
    assert (
        hollow_reply("Ese dato te lo confirma el asesor.", s, None, "y la administracion?") is None
    )


@respx.mock
async def test_respuesta_vacia_reintenta_con_el_dato():
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {})),
        text_resp("¿Cuál de estas opciones te llama la atención? 😊"),
        text_resp("Tengo dos:\n1. *Casa Norte* — $450.000.000\n2. *Apto Sur* — $450.000.000"),
    )
    out = await run(llm, make_payload(inbound={"text": "qué tienen en venta?"}))
    assert "Casa Norte" in out.reply_text and "Apto Sur" in out.reply_text
    assert "quedó VACÍA" in llm.calls[2]["config"].system_instruction


# ------------------------------------------------------------------ P6 inventario inventado


def test_ambas_ciudades_sin_resultados_es_inventado():
    # «Claro que sí, contamos con opciones en ambas ciudades» (solo hay en Chía).
    s = _state(prop(PROP_A, "Apto 101", city="Chía", zone="Arrayanes"))
    t = "¡Claro que sí, contamos con opciones en ambas ciudades! ¿Comprar o arrendar?"
    assert invented_places(t, s)
    assert invented_places("Tenemos apartamentos en Zipaquirá desde 300 millones.", s) == [
        "Zipaquirá"
    ]


def test_decir_que_no_hay_o_lo_que_si_hay_no_es_inventar():
    s = _state(prop(PROP_A, "Apto 101", city="Chía", zone="Arrayanes"))
    assert not invented_places("En Zipaquirá y Bogotá no tenemos; solo en Chía.", s)
    assert not invented_places("No tenemos en Zipaquirá, pero tenemos en Chía, muy cerca.", s)
    assert not invented_places("Tenemos el Apto 101 en Arrayanes, Chía.", s)
    assert not invented_places("¿Te sirve algo en Chía?", s)


@respx.mock
async def test_inventario_inventado_reintenta_buscando():
    mock_search(prop(PROP_A, "Apto 101", city="Chía", zone="Arrayanes"))
    llm = ScriptedLLM(
        text_resp("¡Claro que sí, contamos con opciones en ambas ciudades! 😊"),
        call_resp(("buscar_propiedades", {"city": "Zipaquirá"})),
        text_resp("En Zipaquirá no tengo; en Chía, a 10 minutos, el *Apto 101* en $450.000.000."),
    )
    out = await run(llm, make_payload(inbound={"text": "tienen en Zipaquirá o en Bogotá?"}))
    assert "ambas ciudades" not in out.reply_text
    cfg = llm.calls[1]["config"]
    assert "CRÍTICO NO INVENTAR" in cfg.system_instruction
    assert cfg.tool_config.function_calling_config.allowed_function_names == ["buscar_propiedades"]


@respx.mock
async def test_sin_reintento_cuando_la_respuesta_es_buena():
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))
    llm = ScriptedLLM(text_resp("Hoy solo tenemos en Chía, ¿te muestro las opciones de allá?"))
    await run(llm, make_payload(inbound={"text": "tienen en Zipaquirá?"}))
    assert len(llm.calls) == 1


# ------------------------------------------------------------------ reglas del prompt


def test_menu_complementa_no_reemplaza():
    s = menus_section(MenusIn.model_validate(MENUS))
    assert "COMPLEMENTA tu respuesta, NUNCA la reemplaza" in s
    assert "no enumeres tú las opciones" not in s


def test_reglas_fijas_de_escalar_e_inventario():
    p = _prompt()
    assert '"ya escalé / ya le avisé al asesor" sin haberla llamado' in p
    assert 'Nunca afirmes inventario que no devolvió una herramienta ("en ambas ciudades")' in p
    assert "di que hoy no lo tienes disponible" in p


def test_financiacion_se_responde_y_comprar_o_arrendar_no_va_de_entrada():
    p = _prompt()
    assert "sin tasas ni cuotas, y ofrece un asesor" in p
    assert "«¿Descuento?» → primero el inmueble y su valor" in p
    assert "No abras con «¿comprar o arrendar?»" in p
    assert "Nunca digas que solo hay una foto: las demás están en el enlace de su ficha" in p


def test_linea_base_t216_menu_sin_contenido():
    # Línea base con: «*(Menú de opciones enviado)*» y «¿Alguna de estas…?».
    s = _state()
    assert hollow_reply("*(Menú de opciones enviado)*", s, None, "4 habitaciones")
    assert hollow_reply("¿Alguna de estas te llama la atención?", s, None, "4 habitaciones")
    # Pidió el menú del listado sin escribir el listado.
    s.quick_replies = {"menu": "after_listing"}
    assert hollow_reply("¡Claro! Mira lo que tengo 😊", s, None, "qué tienen?") == (
        "pidió el menú del listado sin escribir el listado"
    )


def test_menu_de_ficha_sin_nombrar_el_inmueble():
    # «y el penthouse?» → «¡Es una excelente opción…!» + menú (sin decir cuál ni datos).
    s = _state(shown=[{"id": PROP_A, "title": "Penthouse 501", "price": 458_000_000}])
    s.quick_replies = {"menu": "after_property"}
    vaga = "¡Es una excelente opción si buscas más espacio y una vista increíble!"
    assert hollow_reply(vaga, s, None, "y el penthouse?")
    assert hollow_reply("El Penthouse 501 tiene terraza 😊", s, None, "y el penthouse?") is None
    # «¿tiene gimnasio?» → «¡Sí, cuenta con gimnasio!» es una respuesta completa.
    assert hollow_reply("¡Sí, cuenta con gimnasio! 💪", s, None, "tiene gimnasio?") is None


def test_el_aviso_de_confirmacion_no_es_la_hora_de_la_visita():
    # P19: «El lunes 7 de diciembre a las 3:00 p. m. te estaré escribiendo» (la hora de la visita).
    from test_reminders_plan import _prompt as prompt_con_bloque

    p = prompt_con_bloque()
    section = p[p.index("**RECORDATORIOS**") :]
    assert "La hora del aviso NO es la de la visita" in section
    assert "«te escribimos antes de la visita para confirmar»" in section


def test_tras_el_aviso_ya_no_se_pide_presentarse():
    # Línea base: «¡Buenas noches! Soy el asistente virtual de Horizonte…».
    con = _prompt(first_contact=True, privacy_notice_sent=True)
    assert "preséntate en una frase corta" not in con and "Preséntate SOLO" not in con
    assert "«[saludo de la hora] ¿Qué estás buscando?»" in con
    sin = _prompt(first_contact=True, privacy_notice_sent=False)
    assert "preséntate en una frase corta" in sin and "Preséntate SOLO" in sin
