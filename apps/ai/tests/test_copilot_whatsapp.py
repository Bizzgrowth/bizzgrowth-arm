"""Copiloto por WhatsApp a nivel excelente (consultas por pregunta, opciones, notas de voz
y formato de WhatsApp).

El prompt pide: una consulta POR PREGUNTA (property_details para el precio de un apartamento),
opciones numeradas cuando el pedido es ambiguo, tolerancia a errores de digitación y notas de voz,
decirle a quien solo consulta que es por su nivel, y formato de WhatsApp (párrafos y listas, sin
Markdown que no se ve). Las acciones nuevas (cerrar citas, encender la IA, registrar clientes) las
valida igual que las demás: solo si vienen en `capabilities`.
"""

from test_copilot import payload

from agent.copilot import COPILOT_SYSTEM, build_input
from agent.copilot_validate import check_intent
from app.copilot_schemas import CopilotRunIn

CAPS = [
    {"name": "property_details", "mode": "query", "description": "Datos", "params": "{}"},
    {"name": "list_appointments", "mode": "query", "description": "Citas", "params": "{}"},
    {"name": "complete_appointment", "mode": "change", "description": "Realizada", "params": "{}"},
    {"name": "resume_bot", "mode": "change", "description": "Encender IA", "params": "{}"},
    {"name": "create_lead", "mode": "change", "description": "Registrar", "params": "{}"},
]
DATA = {
    "capabilities": CAPS,
    "properties": [{"ref": "P1", "title": "Apartamento 406 Reserva del Molino"}],
    "leads": [{"ref": "L1", "name": "Andrés"}],
}


def parsed(**kw) -> CopilotRunIn:
    return CopilotRunIn.model_validate(payload(**{**DATA, **kw}))


def test_dos_preguntas_son_dos_consultas():
    out, why = check_intent(
        {
            "intent": "query",
            "ops": [
                {"action": "property_details", "params": {"property": "P1"}},
                {"action": "list_appointments", "params": {"period": "this_week"}},
            ],
        },
        parsed(),
    )
    assert why is None and out is not None
    assert out.intent == "query" and [o.action for o in out.ops] == [
        "property_details",
        "list_appointments",
    ]


def test_acciones_nuevas_solo_si_estan_en_la_lista():
    ops = [
        {"action": "complete_appointment", "params": {"lead": "L1"}},
        {"action": "resume_bot", "params": {"lead_name": "Andrés"}},
        {"action": "create_lead", "params": {"name": "Pedro", "phone": "3005550199"}},
    ]
    out, why = check_intent({"intent": "actions", "ops": ops}, parsed())
    assert why is None and out is not None and len(out.ops) == 3
    # «Solo consultar»: la API no le manda acciones de cambio → no pasan.
    reader = parsed(capabilities=CAPS[:2], member={"name": "Ana", "can_edit": False})
    out, why = check_intent({"intent": "actions", "ops": ops}, reader)
    assert out is None and why is not None and why.code == "action_not_allowed"


def test_prompt_pide_una_consulta_por_pregunta_y_opciones_numeradas():
    assert "UNA consulta POR PREGUNTA" in COPILOT_SYSTEM and "property_details" in COPILOT_SYSTEM
    assert "opciones NUMERADAS" in COPILOT_SYSTEM
    assert "«el 4o6» = el 406" in COPILOT_SYSTEM and "notas de voz" in COPILOT_SYSTEM


def test_prompt_formato_de_whatsapp_con_ejemplo_bueno_y_malo():
    assert "FORMATO DE WHATSAPP" in COPILOT_SYSTEM
    assert "Nunca Markdown que WhatsApp no muestra (#, **, tablas)" in COPILOT_SYSTEM
    assert "Bien:" in COPILOT_SYSTEM and "Mal:" in COPILOT_SYSTEM


def test_solo_consultar_sabe_explicar_su_nivel():
    text = build_input(parsed(member={"name": "Ana", "can_edit": False}, capabilities=CAPS[:2]))
    assert "su nivel es «Solo consultar»" in text
