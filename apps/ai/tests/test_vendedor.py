"""El Empleado IA responde como VENDEDOR (chats reales de 2026-11/12, anonimizados).

Pruebas de ESTRUCTURA del prompt y de la herramienta de escalación (sin modelo): cada regla nueva
está y cada frase que causó un problema real ya no se le pide al modelo. Los casos completos con
el modelo simulado viven en el banco de evaluación (`evals/escenarios/nuevo-42…45`).
"""

import datetime as dt

from conftest import make_payload

from agent.assistant import resolve
from agent.prompts import build_system_instruction
from tools.declarations import DECLARATIONS

NOW = dt.datetime(2026, 12, 4, 18, 0, tzinfo=dt.UTC)  # viernes 13:00 en Bogotá


def _prompt(block=None, **kw):
    assistant = resolve(
        tenant_name="Constructora Demo",
        timezone="America/Bogota",
        bot_prompt=None,
        catalog_url="https://app.test/p/demo",
        block=make_payload(assistant_config=block).assistant_config if block is not None else None,
    )
    return build_system_instruction(
        contact_name=None,
        appointments=None,
        bot_prompt=None,
        rag_context="",
        now=NOW,
        assistant=assistant,
        **kw,
    )


def _section(p: str, heading: str) -> str:
    start = p.index(heading)
    end = p.find("\n\n**", start)
    return p[start : end if end != -1 else len(p)]


def test_vendedor_corto_sin_excusas_y_con_alternativas():
    s = _section(_prompt(), "**ESPÍRITU COMERCIAL")
    for regla in (
        "VENDEDOR",
        "responde SOLO lo que preguntó",  # (2) información de más
        "nada de datos, fichas, fotos, listas ni avisos que no pidió",
        "Cero excusas o disculpas de relleno",  # (3) excusas reales citadas
        '"no te quiero dar un dato equivocado"',
        "ofrece lo más cercano que sí hay",  # (4) vender en vez de escalar
        "habitaciones, parqueaderos",
        "No repitas una oferta que no tomó",
    ):
        assert regla in s, regla


def test_tras_una_ficha_propone_la_visita_no_las_fotos():
    """Conv 1: la ficha ya salía con su foto y la IA preguntaba «¿Te envío las fotos?»."""
    s = _section(_prompt(), "**ESPÍRITU COMERCIAL")
    assert "tras una ficha, que ya lleva sus fotos: ¿la vemos el sábado?" in s
    assert "¿te muestro las fotos?" not in s


def test_escalacion_cuando_si_y_cuando_no():
    s = _section(_prompt(), "**ESCALACIÓN A UN ASESOR")
    # CUÁNDO SÍ: persona, queja, negociación (fijos), pago/comprobante y lo que no resuelve.
    assert "reason='user_request'" in s and "reason='complaint'" in s
    assert "reason='negotiation'" in s
    assert "Pago, abono o comprobante → reason='user_request'" in s
    assert "nunca confirmas ni rechazas pagos" in s
    assert "impuestos, trámites legales" in s
    # CUÁNDO NO: no hay lo pedido, lo trae la ficha (también la descripción), agenda.
    no = next(line for line in s.splitlines() if line.startswith("- NO escales, VENDE"))
    assert "las habitaciones o los parqueaderos que pide → ofrece lo más cercano" in no
    assert "ver_propiedad, también su descripción" in no
    assert "horarios o visitas → agenda" in no
    # El dato faltante solo se escala si el cliente insiste (ESC-00001/04/05).
    assert "el cliente INSISTE en él" in s and "→ reason='complex_question'" in s
    assert "Pregunta que no puedes responder, algo fuera de tu inventario o un dato" not in s


def test_escalacion_sin_motivo_de_pregunta_igual_dice_cuando_no():
    s = _section(
        _prompt(
            {"nodes": {"escalation": {"reasons": ["asks_for_human", "complaint", "negotiation"]}}}
        ),
        "**ESCALACIÓN A UN ASESOR",
    )
    assert "- NO escales, VENDE" in s and "Pago, abono o comprobante" in s
    assert "complex_question" not in s


def test_herramienta_de_escalar_no_es_para_lo_que_no_hay():
    desc = next(d for d in DECLARATIONS if d["name"] == "crear_escalacion")["description"]
    assert "pago/comprobante" in desc
    assert "NO es para «no hay lo que pide» (ofrece alternativas)" in desc


def test_sin_cita_no_se_menciona_si_no_habla_de_visitas():
    """Conv 4 y 6: «no veo ninguna cita registrada» ante un «hola» o un comprobante."""
    p = _prompt()
    regla = next(line for line in p.splitlines() if "ANTI-ALUCINACIÓN DE CITAS" in line)
    assert "está PROHIBIDO insinuar una cita activa" in regla  # la garantía sigue
    assert "si habla de una visita, di que no ves ninguna cita registrada" in regla
    assert "si no, no hables de citas" in regla


def test_tras_el_aviso_de_privacidad_no_se_vuelve_a_presentar():
    """Conv 2, 3, 7, 11–13, 17: «Soy el asistente virtual…» justo después del aviso."""
    con = _section(_prompt(first_contact=True, privacy_notice_sent=True), "**BIENVENIDA")
    assert "que YA te presentó" in con
    assert "NO digas «Hola» ni «soy el asistente virtual»" in con
    assert "preséntate en una sola frase y responde" not in con
    sin = _section(_prompt(first_contact=True), "**BIENVENIDA")
    assert "preséntate en una sola frase y responde" in sin and "YA te presentó" not in sin


def test_listado_sin_datos_repetidos_ni_cero_mas():
    """«Y hay 0 más en el catálogo» y «· Chía» repetido en cada línea."""
    s = _section(_prompt(), "**LISTADO")
    assert "omite lo igual en todas" in s
    assert "SOLO si viene `more_in_catalog`" in s
