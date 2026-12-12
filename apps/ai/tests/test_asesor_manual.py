"""Educar al Empleado IA: manual de principios, conversaciones modelo, plan y revisión.

Casos: lo escrito junto a una llamada se perdía, «ok» → párrafo, reclamo sin disculpa,
descuento sin el inmueble, dos preguntas de cierre y el formato de WhatsApp («todo pegado»).
"""

import httpx
import respx
from conftest import (
    GW,
    PROP_A,
    PROP_B,
    ScriptedLLM,
    call_resp,
    make_payload,
    prop,
    text_resp,
)
from google.genai import types
from test_engine import mock_search, run
from test_vendedor import _prompt, _section

from agent.engine.plan import asked_items, plan_text
from agent.engine.review import (
    drop_listed_slots,
    review_notes,
    tidy_closing,
    unanswered_features,
)
from agent.engine.said import join_said
from agent.filters import sanitize_response
from agent.leak_guard import guard_leak
from app.menus_schemas import QuickRepliesOut, QuickReplyOptionOut
from tools.state import RunState


def _state(**kw) -> RunState:
    s = RunState(tenant_id="t", phone="573000000000")
    for k, v in kw.items():
        setattr(s, k, v)
    return s


def _both(text: str, *calls: tuple[str, dict]) -> types.GenerateContentResponse:
    """Una ronda con texto para el cliente Y llamadas (lo que hacía Gemini)."""
    parts = [types.Part(text=text)] + [
        types.Part(function_call=types.FunctionCall(name=n, args=a)) for n, a in calls
    ]
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=parts))]
    )


# ----------------------------------------------------------------- lo dicho junto a una llamada

LISTADO = "De 2 habitaciones tengo:\n1. *Casa Norte* — $450.000.000\n2. *Apto Sur* — $450.000.000"


def test_lo_escrito_junto_a_una_llamada_es_parte_de_la_respuesta():
    # el listado salió junto a ofrecer_opciones y solo quedaba «Recuerda… el catálogo».
    out = join_said([LISTADO], "Recuerda que también puedes ver más en el catálogo.")
    assert out.startswith("De 2 habitaciones") and out.endswith("catálogo.")


def test_no_repite_lo_que_el_final_ya_dice_ni_narra_el_proceso():
    assert join_said(["Déjame revisar 🔎"], "Tengo dos opciones.") == "Tengo dos opciones."
    # Si la última ronda vuelve a presentar los inmuebles, manda esa versión (sin duplicar).
    assert join_said([LISTADO], LISTADO + "\n\n¿Cuál te muestro?").count("Casa Norte") == 1
    # un avance junto a crear_escalacion y luego la versión completa con otras
    # palabras → es una reescritura: sale solo la final (antes salía todo dos veces).
    avance = "Ya mismo estoy escalando tu caso con nuestro equipo por los planos del 204."
    final = (
        "Lamento mucho la espera 🙏 Ya escalé tu caso con nuestro equipo por los planos del 204."
    )
    assert join_said([avance], final) == final
    assert join_said([], "Solo final") == "Solo final"


@respx.mock
async def test_motor_conserva_el_listado_escrito_antes_de_la_ultima_ronda():
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        call_resp(("buscar_propiedades", {})),
        _both(LISTADO, ("actualizar_lead", {"notes": "2 hab"})),
        text_resp("¿Cuál te llama la atención? Dime el número 😊"),
    )
    respx.post(f"{GW}/update-lead").mock(
        return_value=httpx.Response(200, json={"success": True, "data": {}})
    )
    out = await run(llm, make_payload(inbound={"text": "qué tienen de 2 habitaciones?"}))
    assert "Casa Norte" in out.reply_text and "Apto Sur" in out.reply_text
    assert out.reply_text.rstrip().endswith("Dime el número 😊")


# ----------------------------------------------------------------- plan (antes de hablar)


def test_plan_lista_todo_lo_que_pidio_en_la_rafaga():
    items = asked_items("qué apartamentos tienen de 2 habitaciones?\ny que tengan balcón")
    assert items == ["qué apartamentos tienen de 2 habitaciones?", "y que tengan balcón"]
    plan = plan_text("qué aptos de 2 hab?\ny que tengan balcón", _state())
    assert "**ANTES DE RESPONDER**" in plan and "«y que tengan balcón»" in plan


def test_plan_ok_molesto_y_manipulacion():
    ok = plan_text("ok", _state(last_questions=["¿Te gustaría agendar una visita?"]))
    assert "es un sí a tu última pregunta (¿Te gustaría agendar una visita?)" in ok
    assert "1–2 líneas" in ok
    assert "disculpa sincera" in plan_text("llevo 3 dias esperando, pésimo servicio", _state())
    assert "retoma" in plan_text("dame el número del dueño", _state(), injection=True)
    assert plan_text("cuánto vale el 406?", _state()) == ""  # sin nada que señalar: sin bloque


# ----------------------------------------------------------------- revisión del borrador


def test_revision_detecta_lo_que_no_respondio():
    # preguntó por balcón y el borrador ni lo menciona.
    assert unanswered_features("2 habitaciones\ny que tengan balcón", LISTADO) == ["balcón"]
    assert unanswered_features("tiene balcón?", "Sí, tiene balcón 🌿") == []
    assert unanswered_features("tiene parqueadero y gimnasio?", "Tiene 1 parqueadero.") == [
        "gimnasio"
    ]


def test_revision_disculpa_ok_corto_y_descuento_con_precio():
    s = _state()
    assert any(
        "disculpa" in n
        for n in review_notes("pésimo servicio", "Entendido. Ya he notificado al equipo.", s)
    )
    assert review_notes("pésimo servicio", "Lamento mucho la demora 🙏 Ya escalé.", s) == []
    largo = "¡Qué bueno! " + "Tengo estos horarios disponibles. " * 12
    assert any("1 o 2 líneas" in n for n in review_notes("ok", largo, s))
    assert review_notes("ok", "¡Listo! ¿Te sirve el lunes 8:00 o 9:30 a. m.?", s) == []
    # «¿tiene descuento?» del 303 → escaló sin decir nada del inmueble.
    s303 = _state(shown_properties=[{"id": PROP_A, "title": "Apto 303", "price": 372_000_000}])
    hueca = "Ese tema lo revisa un asesor; ya le avisé al equipo."
    assert any("precio" in n for n in review_notes("¿tiene algún descuento?", hueca, s303))
    assert review_notes("¿tiene descuento?", "Está en $372.000.000, 70 m².", s303) == []
    # habló del 303 («3 habitaciones, 2 baños») pero sin su precio.
    sin_precio = "Tiene 3 habitaciones, 2 baños y balcón. Ya le avisé al equipo del descuento."
    assert any("precio" in n for n in review_notes("¿tiene descuento?", sin_precio, s303))


@respx.mock
async def test_revision_reescribe_sin_herramientas_y_una_sola_vez():
    llm = ScriptedLLM(
        text_resp("Entendido. Ya he notificado al equipo."),
        text_resp("Lamento mucho la demora, tienes toda la razón 🙏 ¿Me cuentas qué pasó?"),
    )
    out = await run(
        llm, make_payload(inbound={"text": "estoy muy molesta con la demora de ustedes"})
    )
    assert out.reply_text.startswith("Lamento mucho")
    assert len(llm.calls) == 2
    revision = llm.calls[1]
    assert revision["config"].tools is None  # nada se ejecuta dos veces
    # la revisión como mensaje del usuario se leía como un reclamo
    # del cliente. Va en el SISTEMA, con el borrador como dato; la conversación no cambia.
    sistema = revision["config"].system_instruction
    assert "**REVISIÓN INTERNA DE TU BORRADOR**" in sistema and "disculpa" in sistema
    assert "Entendido. Ya he notificado al equipo." in sistema
    assert revision["contents"][-1].role == "user"
    assert "REVISIÓN" not in revision["contents"][-1].parts[0].text


# ----------------------------------------------------------------- forma: una pregunta al final


def test_una_sola_pregunta_de_cierre():
    # /: dos preguntas de cierre en el mismo mensaje.
    t = "Tiene balcón. ¿Te gustaría conocerlo?\n\nTambién el 204 tiene. ¿Te gustaría verlo?"
    assert tidy_closing(t) == "Tiene balcón.\n\nTambién el 204 tiene. ¿Te gustaría verlo?"
    # La pregunta antes del listado pasa al final (el menú no suma la suya).
    a02 = "Tengo estas. ¿Cuál te llama la atención? Dime el número 😊\n\n1. *A* — $1\n2. *B* — $2"
    assert tidy_closing(a02).endswith("2. *B* — $2\n\n¿Cuál te llama la atención?")
    # Una pregunta que pide un dato no es de cierre: no se toca.
    t2 = "¿Para cuándo lo necesitas? ¿Te gustaría verlo el sábado?"
    assert tidy_closing(t2) == t2


# ----------------------------------------------------------------- formato de WhatsApp


def test_el_filtro_de_salida_no_pega_los_parrafos():
    text = "Tengo dos opciones:\n\n1. *Casa Norte*\n2. *Apto Sur*\n\n\n\n¿Cuál te muestro?"
    out = sanitize_response(text)
    assert out == "Tengo dos opciones:\n\n1. *Casa Norte*\n2. *Apto Sur*\n\n¿Cuál te muestro?"
    assert guard_leak(out, "Demo")[0] == out
    assert tidy_closing(out) == out


def test_manual_del_asesor_con_porque_formato_y_conversaciones():
    p = _prompt()
    s = _section(p, "**ESPÍRITU COMERCIAL")
    assert "Tu meta es la VISITA: quien visita, compra" in s
    for n in range(1, 7):
        assert f"\n{n}. " in s
    assert "*negrita* (un asterisco)" in p and "la pregunta de cierre, sola en la última" in p
    convs = _section(p, "**CONVERSACIONES MODELO")
    for caso in ("y con balcón", "4 habitaciones", "380", "pésimo", "a las 3", "«ok»"):
        assert caso in convs, caso
    assert convs.count("✓") >= 6 and convs.count("✗") >= 6
    # Sin agenda: no hay ejemplos de agendar ni de cupos.
    from test_assistant_prompt import _prompt as _prompt_block

    off, _ = _prompt_block({"nodes": {"scheduling": {"enabled": False}}})
    assert "a las 3" not in _section(off, "**CONVERSACIONES MODELO")


def test_los_titulos_nuevos_no_salen_al_cliente():
    for titulo in ("CONVERSACIONES MODELO", "ANTES DE RESPONDER", "REVISIÓN INTERNA"):
        assert guard_leak(f"Te cuento: {titulo} dice que…", "Demo")[1] == "prompt_heading"


def test_con_el_menu_de_horarios_los_cupos_no_salen_dos_veces():
    # «ok» → los cupos en viñetas Y en el menú de horarios.
    text = (
        "¡Excelente! Para que puedas conocerlo, tengo estos horarios:\n\n"
        "- lunes, 7 de diciembre, 8:00 a. m.\n- lunes, 7 de diciembre, 12:00 p. m.\n\n"
        "¿Te queda bien alguno?"
    )
    cupos = QuickRepliesOut(
        menu="offer_slots",
        options=[
            QuickReplyOptionOut(id="menu:slot:2026-12-07T08:00:00-05:00", title="Lun 7 dic, 8:00"),
            QuickReplyOptionOut(id="menu:slot:2026-12-07T12:00:00-05:00", title="Lun 7 dic, 12:00"),
        ],
    )
    out = drop_listed_slots(text, cupos)
    assert "8:00 a. m." not in out and out.endswith("¿Te queda bien alguno?")
    assert drop_listed_slots(text, None) == text  # sin menú los cupos se quedan en el texto


def test_plan_pregunta_vaga_sin_inmueble():
    # «precio?» → «¿qué inmueble buscas?» sin ningún dato.
    assert "dale el rango real" in plan_text("precio?", _state())
    conocido = _state(shown_properties=[{"id": PROP_A, "title": "Apto 303"}])
    assert "rango real" not in plan_text("precio?", conocido)


def test_plan_objecion_de_precio_e_inversionista():
    # y: preguntó el presupuesto / escaló sin dar ningún dato.
    assert "opción real más económica" in plan_text("el 303 está muy caro la verdad", _state())
    inv = plan_text("quiero comprar para arrendar, cuál da mejor rentabilidad?", _state())
    assert "no lo inventes" in inv and "ANTES da lo que sí sabes" in inv


def test_relleno_final_y_narracion_en_medio_no_salen():
    # tras el listado con su pregunta, la última ronda solo dijo «Entendido,
    # quedo atento…» y el menú sumó otra pregunta.: «permíteme consultarlo» en medio.
    listado = LISTADO + "\n\n¿Cuál te llama la atención? Dime el número 😊"
    relleno = "Entendido, quedo atento a saber cuál te gustó más para darte los detalles 😊"
    assert join_said([listado], relleno) == listado
    con_enlace = "Recuerda que también puedes ver más en el catálogo: https://x.test/p"
    assert join_said([listado], con_enlace).endswith(con_enlace)
    medio = "Lamento la espera 🙏\n\nSobre el 204, permíteme consultarlo ahora mismo."
    out = join_said([medio], "¡Sí, el 204 tiene balcón con vista a la montaña!")
    assert "permíteme" not in out and out.startswith("Lamento la espera")


def test_reclamo_con_otras_palabras_tambien_es_reclamo():
    from agent.engine.answer_checks import wants_human

    assert wants_human("les escribí ayer y nadie me respondió, qué falta de seriedad")


@respx.mock
async def test_pregunta_vaga_sin_dato_reintenta_buscando():
    # «precio?» → «¿qué propiedad te interesa?» sin un dato.
    mock_search(prop(PROP_A, "Casa Norte", "REF1"), prop(PROP_B, "Apto Sur", "REF2"))
    llm = ScriptedLLM(
        text_resp("¿Me dices qué propiedad te interesa? 😊"),
        call_resp(("buscar_propiedades", {})),
        text_resp("Tengo desde $450.000.000:\n1. *Casa Norte*\n2. *Apto Sur*\n\n¿Cuál te muestro?"),
    )
    out = await run(llm, make_payload(inbound={"text": "precio?"}))
    assert "$450.000.000" in out.reply_text
    cfg = llm.calls[1]["config"]
    assert cfg.tool_config.function_calling_config.allowed_function_names == ["buscar_propiedades"]
    assert "MUESTRA lo que sí hay" in cfg.system_instruction


def test_competencia_negrita_markdown():
    from agent.engine.review import whatsapp_bold

    # comparar con otra constructora no es negociar ni escalar a secas.
    inc = "en otra constructora me ofrecen uno por 360 millones, por qué los de ustedes valen más?"
    assert "Compara con otra oferta" in plan_text(inc, _state())
    escalo = "Entiendo. Ya le compartí tu comentario al equipo; un asesor te contacta mañana."
    assert any("Compara con otra oferta" in n for n in review_notes(inc, escalo, _state()))
    con_valor = "El 303 está en $372.000.000 con 70 m² y balcón. ¿Lo vemos el sábado?"
    assert review_notes(inc, con_valor, _state()) == []
    # «**Penthouse 501**» (Markdown) sale como negrita de WhatsApp.
    assert whatsapp_bold("1. **Penthouse 501** — *terraza*") == "1. *Penthouse 501* — *terraza*"


async def test_revision_que_pierde_el_listado_no_sale():
    from agent.engine.rewrite import revise

    # la revisión devolvió solo las horas y perdió el listado.
    borrador = LISTADO + "\n\nTiene parqueadero. ¿Te sirve el sábado 9:00 a. m.?"

    async def gen(_contents, _extra):
        return text_resp("9:00 a. m.\n\n10:30 a. m.")

    transcript = [types.Content(role="user", parts=[types.Part(text="hola")])]
    assert await revise(gen, transcript, borrador, ["falta el gimnasio"]) == borrador

    async def bien(_contents, _extra):
        return text_resp(borrador + " El 204 tiene gimnasio.")

    assert "gimnasio" in await revise(bien, transcript, borrador, ["falta el gimnasio"])


def test_el_mismo_menu_fijo_no_se_repite_en_la_conversacion():
    from test_menus import MENUS

    from agent.engine.menu_repeat import recently_offered
    from app.menus_schemas import MenusIn

    class M:
        def __init__(self, role, content):
            self.role, self.content = role, content

    menus = MenusIn.model_validate(MENUS)
    fijo = QuickRepliesOut(menu="after_property")
    marca = (
        "Es muy completo.\n[menú enviado con este mensaje (nota interna: el cliente lo vio como "
        "botones; no lo escribas): Agendar visita · Ver más fotos · Hablar con un asesor]"
    )
    historial = [M("user", "y el 204?"), M("assistant", marca), M("user", "tiene gimnasio?")]
    assert recently_offered(historial, menus, fijo)  # Ya salió hace un mensaje
    assert not recently_offered([M("user", "hola")], menus, fijo)
    cupos = QuickRepliesOut(menu="offer_slots")
    assert not recently_offered(historial, menus, cupos)  # los dinámicos sí se repiten
    # el menú salía de nuevo 6 mensajes después y la nota trae solo las
    # opciones que aplicaban («Agendar visita · Hablar con un asesor»).
    corta = "[menú enviado con este mensaje (nota interna…): Agendar visita · Hablar con un asesor]"
    lejos = [M("assistant", corta), *[M("assistant", f"respuesta {i}") for i in range(6)]]
    assert recently_offered(lejos, menus, fijo)


def test_mostrar_primero_y_retomar_lo_que_pregunto():
    from agent.engine.review import shows_nothing

    # (final6): «un asesor te contacta mañana a partir de las 8:00 a. m.» no es un dato.
    inv = "quiero comprar para arrendar, cuál me da mejor rentabilidad?"
    assert shows_nothing(inv, "Un asesor te contacta mañana a partir de las 8:00 a. m.", _state())
    assert not shows_nothing(inv, "El 102 está en $298.000.000.", _state())
    # (final6): «¿sigue disponible el que te pregunté?» → «Sí, sigue disponible» sin decir cuál.
    s406 = _state(shown_properties=[{"id": PROP_A, "title": "Apartamento 406 Reserva del Molino"}])
    vuelve = "hola de nuevo, sigue disponible el que te pregunté?"
    assert any("406" in n for n in review_notes(vuelve, "¡Sí, sigue disponible! 😊", s406))
    assert review_notes(vuelve, "¡Sí! El 406 sigue disponible, en $425.000.000.", s406) == []
