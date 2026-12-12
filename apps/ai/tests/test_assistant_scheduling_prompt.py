"""en el prompt: cupos libres, reprogramar, tope y confirmación SÍ/NO de cada cita."""

import datetime as dt

from conftest import make_payload

from agent.assistant import resolve
from agent.assistant.sections import appointments_text
from agent.prompts import build_system_instruction

NOW = dt.datetime(2026, 11, 24, 15, 0, tzinfo=dt.UTC)  # martes 10:00 en Bogotá
CITA = {
    "id": "a1",
    "scheduled_at": "2026-11-25T11:00:00-05:00",
    "status": "scheduled",
    "property_title": "Apartamento Chapinero Alto",
    "property_available": True,
}


def _assistant(nodes=None, tools=None):
    block = {"nodes": nodes or {}}
    if tools is not None:
        block["tools"] = tools
    return resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        bot_prompt=None,
        catalog_url=None,
        block=make_payload(assistant_config=block).assistant_config,
        profile=None,
    )


def _prompt(appointments=None, **kw):
    return build_system_instruction(
        contact_name="Juan",
        appointments=appointments,
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        assistant=_assistant(**kw),
    )


def test_herramientas_nuevas_segun_los_nodos():
    a = _assistant()
    assert {"reprogramar_cita", "confirmar_asistencia"} <= set(a.tools)
    sin = _assistant(
        {"scheduling": {"allow_reschedule": False}, "reminders": {"ask_confirmation": False}}
    )
    assert "reprogramar_cita" not in sin.tools and "confirmar_asistencia" not in sin.tools


def test_agendamiento_ofrece_solo_cupos_libres_y_reprograma_sin_cancelar():
    p = _prompt()
    assert "devuelve los cupos LIBRES" in p and "desde=AAAA-MM-DD" in p
    assert "usa reprogramar_cita (NO canceles para volver a agendar)" in p
    assert "Máximo 2 cambios por cita" in p
    assert "cancela la cita anterior" not in p  # el camino alterno de antes de  ya no existe
    assert "discúlpate en UNA frase y ofrece SOLO esas alternativas" in p
    p_off = _prompt(nodes={"scheduling": {"allow_reschedule": False}})
    assert "No cambias la hora de una cita por este chat" in p_off


def test_confirmacion_pendiente_indica_la_herramienta():
    p = _prompt([{**CITA, "client_confirmation": "pending"}])
    assert "CONFIRMACIÓN PENDIENTE" in p and "confirmar_asistencia" in p
    assert "[id: a1]" in p
    sin_tool = _prompt(
        [{**CITA, "client_confirmation": "pending"}],
        nodes={"reminders": {"ask_confirmation": False}},
    )
    assert "CONFIRMACIÓN PENDIENTE" not in sin_tool
    assert "confirmación de asistencia pendiente" in sin_tool


def test_confirmada_y_declinada_quedan_registradas():
    a = _assistant()
    confirmada = appointments_text([{**CITA, "client_confirmation": "confirmed"}], a)
    assert "YA confirmó que asiste" in confirmada
    no = {**CITA, "status": "cancelled", "client_confirmation": "declined"}
    declinada = appointments_text([no], a)
    assert "respondió que NO asiste: la cita quedó CANCELADA" in declinada
    assert "ofrécele reagendar" in declinada
    sin_rebook = _assistant({"scheduling": {"offer_rebook_on_cancel": False}})
    assert "ofrécele reagendar" not in appointments_text([no], sin_rebook)
    # Una cancelada por otro motivo no se describe como un NO.
    assert "NO asiste" not in appointments_text([{**CITA, "status": "cancelled"}], a)


def test_reprogramaciones_y_tope():
    a = _assistant()
    assert "ya se reprogramó 1 vez" in appointments_text([{**CITA, "rescheduled_count": 1}], a)
    tope = appointments_text([{**CITA, "rescheduled_count": 2}], a)
    assert "ya se reprogramó 2 veces" in tope and "llegó al máximo" in tope
    assert "llegó al máximo" not in appointments_text([{**CITA, "rescheduled_count": 2}], None)


def test_recordatorios_explican_el_si_no():
    p = _prompt()
    assert "confirmar_asistencia(respuesta='si'|'no')" in p
    assert "no vuelvas a registrarla" in p


def test_la_propiedad_no_disponible_manda_sobre_la_confirmacion():
    texto = appointments_text(
        [{**CITA, "property_available": False, "client_confirmation": "pending"}], _assistant()
    )
    assert "YA NO ESTÁ DISPONIBLE" in texto and "CONFIRMACIÓN PENDIENTE" not in texto


def test_agenda_sin_preguntar_todo_bien():
    """Falla real 2026-11-30: «¿Todo bien?» antes de agendar y el cliente no respondió."""
    p = _prompt()
    assert "llama solicitar_cita YA" in p and "sin preguntar «¿todo bien?»" in p
    assert "solo DESPUÉS de que confirme" not in p


VISITORS = ["full_name", "document_id", "visitors_count"]


def test_cuantas_personas_y_los_datos_de_cada_una():
    p = _prompt(nodes={"scheduling": {"required_data": VISITORS}})
    assert "Pregunta SIEMPRE cuántas personas van" in p
    assert "pide también nombre completo y cédula de CADA acompañante" in p
    assert "Asistentes (N): 1) Nombre – CC 123" in p
    assert "CADA acompañante" not in _prompt()  # sin «cuántas personas» en los datos


def test_acompanante_sin_cedula_no_frena_la_cita():
    """Conv 10 real: «Sin la cédula de tu acompañante no puedo agendar» y se perdió la visita."""
    p = _prompt(nodes={"scheduling": {"required_data": VISITORS}})
    assert "NO frenes la cita por eso" in p
    assert "agenda YA" in p
    assert "Acompañante pendiente" in p
    assert "antes de la visita" in p
    assert "Nunca digas que sin ella no puedes agendar" in p
    assert "no agendes hasta tener los nombres de todos" not in p


def test_exigir_acompanantes_es_configurable():
    """Encendido: no agenda sin el NOMBRE de cada acompañante; la cédula nunca frena."""
    p = _prompt(
        nodes={"scheduling": {"required_data": VISITORS, "companions_before_booking": True}}
    )
    assert "pide nombre completo y cédula de CADA acompañante" in p
    assert "no agendes hasta tener los nombres de todos (la cédula que falte no frena)" in p
    assert "NO frenes la cita por eso" not in p


def test_la_cedula_nunca_frena_la_cita():
    """Sin la cédula de la acompañante no agendó y se perdió."""
    p = _prompt()  # por defecto se pide nombre y cédula
    assert "Antes de agendar pide nombre completo y número de cédula" in p
    assert "La cédula (suya o de un acompañante) NUNCA frena la cita" in p
    assert "anota «Cédula pendiente»" in p and "antes de la visita" in p
    assert "Nunca digas que sin ella no puedes agendar" in p
    assert "Con la hora ELEGIDA y su nombre" in p and "TODOS los datos" not in p
    sin_cedula = _prompt(nodes={"scheduling": {"required_data": ["full_name"]}})
    assert "Cédula pendiente" not in sin_cedula and "número de cédula" not in sin_cedula
