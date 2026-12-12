"""Mensajes editados o borrados: la IA los ve marcados y NO puede editar ni borrar mensajes.

La API marca el historial (`apps/api/src/modules/messaging/ai-trace.ts`): "[editado; antes decía:
…]" y "[el cliente borró este mensaje; decía: …]". Aquí se fija que el turno le explica cómo
tratarlos (con tacto) SOLO cuando el historial los trae, y que ninguna herramienta declarada al
modelo edita o borra mensajes (la lista blanca de la pasarela lo fija del lado de la API:
`route-manifest.int.test.ts`).
"""

from __future__ import annotations

import datetime as dt

from agent.engine.trace import TRACE_RULE, trace_note
from agent.prompts import build_system_instruction
from app.assistant_vocabulary import ASSISTANT_TOOLS
from tools.declarations import DECLARATIONS

NOW = dt.datetime(2026, 11, 28, 15, 0, tzinfo=dt.UTC)


def _prompt(extra: str = "") -> str:
    return build_system_instruction(
        contact_name="Ana",
        tenant_name="Andina",
        appointments=[],
        bot_prompt=None,
        rag_context=None,
        now=NOW,
        extra_context=extra,
    )


def test_la_regla_solo_aparece_si_el_historial_trae_marcas():
    assert trace_note(["Hola", "Busco apartamento en Chapinero"]) == ""
    editado = ['El de 2 habitaciones [editado; antes decía: "El de 3 habitaciones"]']
    borrado = ['[el cliente borró este mensaje; decía: "mi cédula es 123"]']
    assert trace_note(editado) == TRACE_RULE
    assert trace_note(borrado) == TRACE_RULE
    assert trace_note(['[el equipo borró este mensaje y el cliente ya no lo ve; decía: "x"]'])


def test_el_prompt_lleva_la_regla_con_tacto_en_el_contexto_actual():
    p = _prompt(trace_note(['[el cliente borró este mensaje; decía: "hola"]']))
    assert "Vale lo ÚLTIMO" in p and "no le digas que viste algo borrado" in p
    assert p.index("**CONTEXTO ACTUAL**") < p.index("Vale lo ÚLTIMO")
    assert "Vale lo ÚLTIMO" not in _prompt()


def test_ninguna_herramienta_edita_ni_borra_mensajes():
    nombres = [d["name"] for d in DECLARATIONS] + list(ASSISTANT_TOOLS)
    prohibidas = ("editar", "borrar", "eliminar", "edit", "delete", "revoke")
    for nombre in nombres:
        assert not any(p in nombre for p in prohibidas), nombre
    for d in DECLARATIONS:
        texto = f"{d['name']} {d.get('description', '')}".lower()
        assert "editar mensaje" not in texto and "borrar mensaje" not in texto
