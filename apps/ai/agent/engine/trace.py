"""Mensajes editados o borrados en el historial.

La API los marca (`apps/api/src/modules/messaging/ai-trace.ts`): "[editado; antes decía: …]" y
"[el cliente borró este mensaje; decía: …]" (o "[el equipo borró este mensaje …]"). La regla de
cómo tratarlos va en el CONTEXTO ACTUAL SOLO cuando el historial los trae: el núcleo fijo del
prompt no crece (caché de prefijos y tope de tamaño) y el modelo la lee justo cuando importa.
La IA no tiene herramientas para editar ni borrar mensajes (lista blanca de la pasarela).
"""

from __future__ import annotations

from collections.abc import Iterable

EDIT_MARK = "[editado; antes decía:"
DELETE_MARKS = ("[el cliente borró este mensaje", "[el equipo borró este mensaje")

TRACE_RULE = (
    '[Mensajes corregidos o borrados: en el historial hay marcas "[editado; antes decía: ...]" o'
    ' "[... borró este mensaje; decía: ...]". Vale lo ÚLTIMO que escribió el cliente; lo anterior'
    " o borrado úsalo solo para entender el contexto, con tacto: no le digas que viste algo"
    " borrado ni le recuerdes lo que corrigió, salvo que sea necesario para atenderlo bien. Lo que"
    " el equipo borró el cliente ya no lo ve: no lo repitas.]"
)


def trace_note(contents: Iterable[str]) -> str:
    """La regla si algún mensaje del historial trae una marca; si no, nada."""
    for text in contents:
        if EDIT_MARK in text or any(m in text for m in DELETE_MARKS):
            return TRACE_RULE
    return ""
