"""Una función pura por nodo: recibe el contexto del turno y devuelve su sección ("" si no aplica)."""

from agent.assistant.sections.current import appointments_text, current_section
from agent.assistant.sections.escalation import escalation_section
from agent.assistant.sections.hours import hours_now_section, hours_section
from agent.assistant.sections.knowledge import knowledge_section
from agent.assistant.sections.memory import memory_data_section, memory_section
from agent.assistant.sections.qualification import qualification_section
from agent.assistant.sections.reminders import reminders_section
from agent.assistant.sections.rules import rules_section
from agent.assistant.sections.sales import sales_section
from agent.assistant.sections.scheduling import scheduling_section
from agent.assistant.sections.search import search_section
from agent.assistant.sections.style import style_section
from agent.assistant.sections.welcome import welcome_section

# Nodos de flujo ESTÁTICOS en el orden sugerido del lienzo (§5.1): calificación → búsqueda →
# agenda → recordatorios → escalación. La bienvenida (depende de si es el primer contacto) y el
# "¿está el equipo en horario ahora?" van en el contexto del turno (caché de prefijos).
FLOW_SECTIONS = (
    qualification_section,
    search_section,
    scheduling_section,
    reminders_section,
    escalation_section,
)

__all__ = [
    "FLOW_SECTIONS",
    "appointments_text",
    "current_section",
    "escalation_section",
    "hours_now_section",
    "hours_section",
    "knowledge_section",
    "memory_data_section",
    "memory_section",
    "qualification_section",
    "reminders_section",
    "rules_section",
    "sales_section",
    "scheduling_section",
    "search_section",
    "style_section",
    "welcome_section",
]
