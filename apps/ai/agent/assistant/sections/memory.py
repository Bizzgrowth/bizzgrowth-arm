"""N9 Memoria (obligatorio): reglas para no olvidar + la memoria de ESTE cliente.

La profundidad (`depth`) ya se aplicó al recortar la ventana del historial (runtime). Garantía:
`consultar_historial` siempre disponible y nunca se inventa lo conversado.
"""

from __future__ import annotations

from agent.assistant.context import PromptContext

MEMORY_RULES = """**MEMORIA (no olvides nada de lo que te dijo este cliente)**
- Antes de preguntar, revisa la MEMORIA DE ESTE CLIENTE y el historial: no pidas de nuevo lo que ya dio (nombre, presupuesto, zona, tipo, habitaciones, fechas, forma de pago) ni presentes como nuevas las propiedades que ya vio; si retoma días después, salúdalo por su nombre y sigue donde quedaron (quien vuelve ya confía: no lo hagas empezar de cero).
- Lo dicho o mostrado antes que no ves → consultar_historial con palabras clave (texto='presupuesto'); si no aparece, dilo: NUNCA inventes lo conversado.
- Objeciones, fechas, preferencias (crédito, subsidio, mascotas…) y propiedades descartadas → guárdalas con actualizar_lead (objecion, fecha, dato_clave, propiedad_descartada_id + motivo_descarte).
- Pregunta por crédito/financiación/subsidio o pide visitar → actualizar_lead(senal_interes='financing'|'visit_request'): su asesor lo llama a tiempo."""


def memory_section(ctx: PromptContext) -> str:  # noqa: ARG001 — firma común de las secciones
    """Reglas de memoria (ESTÁTICAS: van en el prefijo que reutiliza la caché)."""
    return MEMORY_RULES


def memory_data_section(ctx: PromptContext) -> str:
    """La memoria de ESTE cliente (perfil y resumen): va en el contexto del turno."""
    return (ctx.memory_text or "").strip()
