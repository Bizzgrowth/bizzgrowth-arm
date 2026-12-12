"""(loop.py): el razonamiento que entrega el proveedor (partes `thought`) se junta para la
traza interna de la Bandeja, recortado a 4000 caracteres; la respuesta al cliente no lo lleva."""

from google.genai import types

from agent.engine.loop import REASONING_MAX, Usage, _text_of
from app.schemas import AgentRunOut


def _resp(*parts: types.Part) -> types.GenerateContentResponse:
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=list(parts)))]
    )


def test_junta_el_razonamiento_y_no_lo_mezcla_con_la_respuesta():
    usage = Usage()
    resp = _resp(
        types.Part(text="Busca arriendo en Laureles; primero miro el catálogo.", thought=True),
        types.Part(text="¡Hola! Tengo 3 opciones."),
    )
    usage.add(resp)
    usage.add(_resp(types.Part(text="Hay 3 resultados: los listo.", thought=True)))
    assert usage.reasoning() == (
        "Busca arriendo en Laureles; primero miro el catálogo.\n\nHay 3 resultados: los listo."
    )
    assert _text_of(resp) == "¡Hola! Tengo 3 opciones."


def test_sin_razonamiento_es_none_y_largo_se_recorta():
    usage = Usage()
    usage.add(_resp(types.Part(text="Respuesta")))
    assert usage.reasoning() is None
    for _ in range(3):
        usage.add(_resp(types.Part(text="x" * 3000, thought=True)))
    text = usage.reasoning()
    assert text is not None
    assert len(text) == REASONING_MAX
    assert text.endswith("…")


def test_el_contrato_de_vuelta_lo_lleva_opcional():
    fields = AgentRunOut.model_fields
    assert "reasoning" in fields
    assert fields["reasoning"].default is None
