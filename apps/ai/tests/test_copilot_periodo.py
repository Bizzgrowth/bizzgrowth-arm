"""El copiloto respeta el PERIODO que pide la persona («hoy», «ayer», «esta semana»…).

El prompt pide que toda consulta lleve `period` cuando el mensaje nombra uno (y la consulta de
actividad de mensajes `inbox_activity`), y la validación deja el periodo con su clave: un alias
(«hoy», «week») se traduce y uno que no se entiende se quita para que la API aplique el del texto.
"""

from test_copilot import payload

from agent.copilot import COPILOT_SYSTEM
from agent.copilot_validate import check_intent, normalize_period
from app.copilot_schemas import CopilotRunIn

CAPS = [
    {"name": "list_leads", "mode": "query", "description": "Clientes", "params": "{}"},
    {"name": "inbox_activity", "mode": "query", "description": "Mensajes", "params": "{}"},
    {"name": "stats", "mode": "query", "description": "Cifras", "params": "{}"},
]


def parsed() -> CopilotRunIn:
    return CopilotRunIn.model_validate(payload(capabilities=CAPS))


def _ops(params: dict) -> list:
    out, why = check_intent(
        {"intent": "query", "ops": [{"action": "inbox_activity", "params": params}]}, parsed()
    )
    assert why is None and out is not None
    return out.ops


def test_periodo_con_clave_se_conserva():
    assert _ops({"period": "yesterday"})[0].params == {"period": "yesterday"}


def test_alias_en_espanol_se_traduce():
    assert _ops({"period": "hoy"})[0].params == {"period": "today"}
    assert _ops({"period": "Semana pasada"})[0].params == {"period": "last_week"}


def test_periodo_que_no_se_entiende_se_quita():
    # La API aplica entonces el periodo que nombra el texto (red de seguridad determinista).
    assert _ops({"period": "cuando sea", "limit": 5})[0].params == {"limit": 5}


def test_sin_periodo_no_inventa_uno():
    assert normalize_period({"status": "nuevo"}) == {"status": "nuevo"}
    assert normalize_period({"period": None}) == {"period": None}


def test_prompt_exige_el_periodo_y_la_consulta_de_mensajes():
    assert "PERIODOS" in COPILOT_SYSTEM
    assert "inbox_activity" in COPILOT_SYSTEM
    assert "Nunca contestes con datos de todos los tiempos" in COPILOT_SYSTEM
    assert "nunca del" in COPILOT_SYSTEM and "equipo" in COPILOT_SYSTEM
