"""Seguir educando al Empleado IA.

-  (por tercera vez): mostraba el valor con precios pero cerraba con «¿cuál te llama la
  atención?»: la regla del LISTADO contradecía el principio 5 (cada cierre camina hacia la visita).
-: el plan CORTABA la frase larga del mensaje enorme («…somos 4, nec…») y justo ahí iban
  parqueadero, gimnasio y presupuesto; el plan ahora dice lo que la revisión va a mirar.
"""

import datetime as dt

import httpx
import respx
from conftest import GW, LEAD_ID, TENANT_ID, text_resp
from google.genai import types
from test_asesor_manual import _state
from test_vendedor import _prompt

from agent.engine.guard import TurnClock
from agent.engine.loop import (
    MAX_CALLS_PER_ROUND,
    TOO_MANY_CALLS,
    GenerationSettings,
    _execute_round,
)
from agent.engine.meta_notes import drop_repeat_greeting, question_last, strip_meta
from agent.engine.plan import asked_items, plan_text
from agent.engine.review import asked_features, review_notes, unanswered_features
from agent.engine.rewrite import revise
from app.schemas import MessageIn
from tools.runtime import ToolRuntime
from tools.runtime.common import ESCALATION_ONCE_NOTE
from tools.state import RunState

MENSAJE_ENORME = (
    "Hola buenas tardes, le cuento que estoy buscando apartamento para mi familia, somos 4, "
    "necesito 3 habitaciones, que tenga parqueadero y si es posible gimnasio, mi presupuesto es "
    "hasta 400 millones. Aceptan crédito hipotecario? y cuánto es la administración más o menos? "
    "quisiera ir a verlo este sábado en la mañana"
)


def test_mensaje_enorme_el_plan_no_corta_lo_que_pidio():
    items = asked_items(MENSAJE_ENORME)
    joined = " ".join(items)
    for pedido in ("3 habitaciones", "parqueadero", "gimnasio", "400 millones", "sábado"):
        assert pedido in joined, pedido
    assert all(len(i) <= 90 for i in items) and not any(i.endswith("…") for i in items)
    plan = plan_text(MENSAJE_ENORME, _state())
    assert "Pidió: parqueadero, gimnasio, administración." in plan
    assert "parking_spots" in plan


def test_plan_de_caracteristicas_solo_cuando_hay_algo_que_senalar():
    assert asked_features("¿el 204 tiene balcón?") == ["balcón"]
    assert "Pidió:" not in plan_text("¿el 204 tiene balcón?", _state())
    assert "Pidió: parqueadero, gimnasio." in plan_text("tiene parqueadero y gimnasio?", _state())


def test_revision_de_caracteristicas_dice_donde_esta_el_dato():
    listado = (
        "Tengo estas:\n1. *Apto 204* — $389.000.000 · 72 m² (gimnasio)\n"
        "2. *Apto 303* — $372.000.000 · 70 m²\n\n¿Cuál quieres conocer?"
    )
    assert unanswered_features(MENSAJE_ENORME, listado) == ["parqueadero", "administración"]
    notes = review_notes(MENSAJE_ENORME, listado, _state())
    assert any("parking_spots" in n and "parqueadero" in n for n in notes)


def test_competencia_con_precios_pero_sin_proponer_la_visita_se_revisa():
    inc = (
        "en otra constructora me ofrecen uno de 3 habitaciones por 360 millones, por qué valen más?"
    )
    # valor con precios y «¿Cuál te llama la atención?» sin visita.
    sin_visita = (
        "Aquí tienes nuestras opciones:\n1. *Apto 303* — $372.000.000 · 70 m²\n"
        "2. *Apto 204* — $389.000.000 · 72 m²\n\n¿Cuál te llama la atención? Dime el número 😊"
    )
    notes = review_notes(inc, sin_visita, _state())
    assert any("conocerlo en persona" in n for n in notes)
    con_visita = sin_visita.replace("¿Cuál te llama la atención?", "¿Cuál quieres conocer?")
    assert review_notes(inc, con_visita, _state()) == []


async def test_falta_una_caracteristica_se_agrega_la_frase_no_se_rehace_el_mensaje():
    # la reescritura completa se descartaba (reescrita=False) y el
    # cliente se quedaba sin el dato. Ahora el modelo escribe SOLO la frase y va antes de la pregunta.
    borrador = (
        "Tengo estas:\n1. *Apto 204* — $389.000.000 · 72 m²\n2. *Apto 303* — $372.000.000\n\n"
        "¿Cuál quieres conocer? Dime el número 😊"
    )
    notes = review_notes(MENSAJE_ENORME, borrador, _state())
    vistos: list[str] = []

    async def gen(_contents, extra):
        vistos.append(extra)
        return text_resp("Los dos tienen 1 parqueadero. ¿Te sirve?")

    transcript = [types.Content(role="user", parts=[types.Part(text=MENSAJE_ENORME)])]
    out = await revise(gen, transcript, borrador, notes)
    assert "Escribe SOLO la frase" in vistos[0] and borrador in vistos[0]
    assert out.startswith("Tengo estas:\n1. *Apto 204*")  # el listado intacto
    assert out.endswith("Los dos tienen 1 parqueadero.\n\n¿Cuál quieres conocer? Dime el número 😊")

    async def nada(_contents, _extra):
        return text_resp("¡Claro! Con gusto te ayudo.")  # no nombra lo que faltaba

    assert await revise(nada, transcript, borrador, notes) == borrador

    async def todo(_contents, _extra):
        return text_resp("Tiene parqueadero. " + "x" * 400)  # rehízo todo: no es un complemento

    assert await revise(todo, transcript, borrador, notes) == borrador


async def test_descuento_sin_precio_se_agrega_el_precio_tras_el_primer_parrafo():
    # habló del 303 y escaló el descuento sin decir su precio.
    borrador = (
        "Tiene tres habitaciones y balcón.\n\nLe pasé tu pregunta del precio a un asesor; te "
        "escribe mañana desde las 8:00 a. m."
    )
    notes = [
        n for n in review_notes("¿tiene descuento?", borrador, _state(properties_seen={"p": {}}))
    ]
    assert notes and notes[0].startswith("Pidió descuento o negociar")

    async def gen(_contents, _extra):
        return text_resp("Está en $372.000.000, con 70 m².")

    transcript = [types.Content(role="user", parts=[types.Part(text="¿tiene descuento?")])]
    out = await revise(gen, transcript, borrador, notes)
    assert out.split("\n\n")[1] == "Está en $372.000.000, con 70 m²."

    async def sin_precio(_contents, _extra):
        return text_resp("Es una gran opción.")

    assert await revise(sin_precio, transcript, borrador, notes) == borrador


def test_no_vuelve_a_saludar_en_una_conversacion_seguida():
    # «¡Hola, Camila! Qué buena pregunta.» en el cuarto mensaje.
    now = dt.datetime(2026, 12, 6, 20, 0, tzinfo=dt.UTC)

    def hace(h: float) -> MessageIn:
        at = (now - dt.timedelta(hours=h)).isoformat()
        return MessageIn(role="assistant", content="x", created_at=at)

    texto = "¡Hola, Camila! Qué buena pregunta, de los que te mencioné dos tienen patio."
    assert drop_repeat_greeting(texto, [hace(0.1)], now).startswith("Qué buena pregunta")
    # Otro día (o primer mensaje) sí se saluda.
    assert drop_repeat_greeting(texto, [hace(30)], now) == texto
    assert drop_repeat_greeting(texto, [], now) == texto
    assert drop_repeat_greeting("¡Hola! ¿Cómo vas?", [hace(0.1)], now) == "¡Hola! ¿Cómo vas?"


@respx.mock
async def test_una_escalacion_por_turno_aunque_la_pida_muchas_veces(gateway):
    # creó dos escalaciones y llamó ~90 veces.
    route = respx.post(f"{GW}/create-escalation").mock(
        return_value=httpx.Response(
            201, json={"success": True, "data": {"id": "e1", "ticket_number": "T-1"}}
        )
    )
    rt = ToolRuntime(gateway, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID))
    first = await rt.execute("crear_escalacion", {"reason": "complaint"})
    assert first["success"] and route.call_count == 1
    for _ in range(3):
        again = await rt.execute("crear_escalacion", {"reason": "complex_question"})
        assert again == {"success": True, "note": ESCALATION_ONCE_NOTE}
    assert route.call_count == 1


async def test_ronda_con_demasiadas_llamadas_no_las_ejecuta_todas():
    class Runtime:
        def __init__(self):
            self.state = RunState(tenant_id=TENANT_ID)
            self.n = 0

        async def execute(self, name, args):
            self.n += 1
            return {"success": True}

    rt = Runtime()
    calls = [types.FunctionCall(name="actualizar_lead", args={"notes": str(i)}) for i in range(25)]
    results = await _execute_round(
        rt, calls, GenerationSettings(temperature=1.0), TurnClock(60, 60)
    )
    assert rt.n == MAX_CALLS_PER_ROUND and len(results) == 25
    assert results[-1] == {"success": False, "error": TOO_MANY_CALLS}


def test_notas_internas_no_salen_y_la_pregunta_queda_al_final():
    # y.
    a38 = "Tengo estas.\n\n¿Cuál quieres conocer?\n\n*(Nota interna: ofrecí el menú.)*"
    assert strip_meta(a38) == "Tengo estas.\n\n¿Cuál quieres conocer?"
    a12 = "¿Qué te gustaría hacer?\n[menú enviado: Agendar visita · Hablar con un asesor]"
    assert strip_meta(a12) == "¿Qué te gustaría hacer?"
    assert strip_meta("El [apto 204] tiene balcón.") == "El [apto 204] tiene balcón."
    # el paréntesis después de la pregunta pasa antes de ella, sin paréntesis.
    a36 = "1. *A*\n2. *B*\n\n¿Cuál quieres conocer?\n\n*(Ten en cuenta que mañana te escriben)*"
    assert question_last(a36) == (
        "1. *A*\n2. *B*\n\nTen en cuenta que mañana te escriben.\n\n¿Cuál quieres conocer?"
    )
    assert question_last("Hola.\n\n(sin pregunta antes)") == "Hola.\n\n(sin pregunta antes)"


def test_comparar_dos_propios_cierra_proponiendo_verlos():
    # diferencias bien dadas y «¿revisemos más detalles?».
    inc = "mi esposa quiere el penthouse y yo el 406, qué diferencias tienen?"
    sin = "El 501 tiene terraza y 90 m²; el 406, 78 m².\n\n¿Les gustaría revisar más detalles?"
    assert any("verlas en persona" in n for n in review_notes(inc, sin, _state()))
    con = sin.replace("¿Les gustaría revisar más detalles?", "¿Los vemos juntos el sábado?")
    assert review_notes(inc, con, _state()) == []


def test_el_listado_cierra_hacia_la_visita_como_dice_el_principio_5():
    p = _prompt()
    assert "«¿Cuál quieres conocer? Dime el número 😊»" in p
    assert "tras un listado: ¿cuál quieres conocer?" in p
    assert "¿Cuál te llama la atención? Dime el número" not in p
