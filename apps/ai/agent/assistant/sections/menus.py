"""Sección del prompt con los menús de opciones (solo si la inmobiliaria los encendió).

Va al FINAL del prompt de sistema (después del contexto del turno) para no romper la caché del
prefijo estático. Solo nombra los casos encendidos y los textos de la inmobiliaria.

La regla «no enumeres tú las opciones» se entendía como «el menú ES la
respuesta» y salían respuestas vacías («¿Cuál de estas opciones te llama la atención?» sin
ninguna; «cuánto vale» → solo el menú). Contrato invertido: el texto SIEMPRE trae la respuesta y
el listado; la API quita solo lo duplicado (`messaging/menus/dedupe.ts`).
"""

from __future__ import annotations

from app.menus_schemas import MenusIn


def menus_section(menus: MenusIn | None) -> str:
    if menus is None or not menus.enabled:
        return ""
    c = menus.cases
    lines: list[str] = []
    if menus.case_on("after_property"):
        titles = " · ".join(o.title for o in c.after_property.options)
        lines.append(f"- 'despues_de_inmueble': al presentar UN inmueble (opciones: {titles}).")
    if menus.case_on("after_listing"):
        lines.append(
            "- 'despues_de_listado': al listar 2 o más inmuebles (cada uno será una opción; "
            f"hasta {c.after_listing.max_options})."
        )
    if menus.case_on("offer_slots"):
        lines.append(
            "- 'horarios': al ofrecer cupos de consultar_disponibilidad; pasa en `horarios` los "
            f"`start` exactos que ofreces (2 a {c.offer_slots.max_options})."
        )
    if menus.case_on("closing"):
        titles = " · ".join(o.title for o in c.closing.options)
        lines.append(
            f"- 'cierre': al cerrar una respuesta sin pregunta abierta (opciones: {titles})."
        )
    if not lines:
        return ""
    return "\n".join(
        [
            "**MENÚS DE OPCIONES** (el cliente las pulsa o responde con el número)",
            "Cuando ayude a decidir el siguiente paso, llama `ofrecer_opciones` UNA vez con el caso:",
            *lines,
            "El menú COMPLEMENTA tu respuesta, NUNCA la reemplaza: tu texto trae SIEMPRE la "
            "respuesta completa (el dato que pidió: precio, metros, sí/no; la ficha; o el listado "
            "numerado con sus datos) y el menú va DESPUÉS. Nunca escribas «estas opciones», "
            "«estos espacios:» o «¿cuál te llama la atención?» sin haberlas escrito tú. Lo que el "
            "menú repita, lo quita el sistema. Cierra con tu pregunta concreta o sin pregunta; "
            "no agregues una genérica («¿qué quieres hacer?»).",
            "Sin menú cuando el cliente está dando datos (nombre, cédula), en quejas o si ya lo "
            "ofreciste en tu mensaje anterior. Si el cliente elige una opción, llega como su "
            "mensaje con «[eligió la opción …]»: actúa según esa opción.",
        ]
    )
