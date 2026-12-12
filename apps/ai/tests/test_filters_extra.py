"""Sanitización de respuestas y límite de propiedades por respuesta."""

from agent.filters import sanitize_response
from agent.replies import limit_property_sections, mentioned_properties


def test_sanitize_quita_errores_tecnicos():
    out = sanitize_response("Hola Juan\nTuve un problema técnico con eso\nTe busco algo")
    assert "problema técnico" not in out.lower()
    assert "Te busco algo" in out


def test_saludo_duplicado():
    out = sanitize_response("Hola Juan!\n\nHola, ¿cómo estás?\n\n¿Qué buscas?")
    assert out.count("Hola") == 1


def test_sanitize_codigo_puro_queda_vacio():
    assert sanitize_response("```python\nbuscar_propiedades()\n```").strip() == ""


def test_limite_de_tres_propiedades():
    text = "Intro\n" + "\n".join(f"🏠 *Casa {i}*\nRef: R{i}" for i in range(5))
    out = limit_property_sections(text, 3)
    assert out.count("🏠") == 3 and "Casa 3" not in out and "Casa 2" in out


def test_limite_no_toca_si_cabe():
    text = "Intro\n🏠 *Casa 1*"
    assert limit_property_sections(text, 3) == text


def test_propiedades_mencionadas_por_id_ref_o_titulo():
    props = {
        "id-1": {"title": "Casa Norte", "property_code": "R-1"},
        "id-2": {"title": "Apto Sur", "property_code": "R-2"},
        "id-3": {"title": "Loft Centro", "property_code": ""},
    }
    assert mentioned_properties("mira la casa norte!", props) == ["id-1"]
    assert mentioned_properties("Ref: R-2", props) == ["id-2"]
    assert mentioned_properties("link /id-3", props) == ["id-3"]
    assert mentioned_properties("nada", props) == []
