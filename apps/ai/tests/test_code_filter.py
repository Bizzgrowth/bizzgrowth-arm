"""Tests para las funciones looks_like_code y strip_code_lines en filters.py."""

from agent.filters import looks_like_code as _looks_like_code
from agent.filters import strip_code_lines as _strip_code_lines


class TestLooksLikeCode:
    def test_empty_string(self):
        assert _looks_like_code("") is False
        assert _looks_like_code(None) is False

    def test_normal_text_not_code(self):
        assert _looks_like_code("Hola! Buscas renta o compra?") is False
        assert _looks_like_code("Tenemos 3 apartamentos disponibles") is False
        assert _looks_like_code("El precio es $1.500.000 COP") is False

    def test_tool_call_comment(self):
        assert _looks_like_code("# Tool call: buscar_propiedades") is True
        assert _looks_like_code("# tool call: solicitar_cita") is True

    def test_mixed_text_and_tool_call(self):
        text = "Buscando opciones...\n# Tool call: buscar_propiedades"
        assert _looks_like_code(text) is True

    def test_print_statement(self):
        assert _looks_like_code("print('hola')") is True

    def test_default_api(self):
        assert _looks_like_code("default_api.search()") is True

    def test_code_fences(self):
        assert _looks_like_code("```python\nprint('hi')```") is True
        assert _looks_like_code("```\ncode\n```") is True

    def test_import_statement(self):
        assert _looks_like_code("import json") is True

    def test_def_function(self):
        assert _looks_like_code("def buscar(tipo):") is True

    def test_tool_function_names(self):
        assert _looks_like_code("buscar_propiedades(operation_type='rent')") is True
        assert _looks_like_code("solicitar_cita(scheduled_at='2026')") is True
        assert _looks_like_code("actualizar_lead(status='qualified')") is True
        assert _looks_like_code("crear_escalacion(reason='user_request')") is True
        assert _looks_like_code("enviar_media(url='http://...')") is True

    def test_property_ref_not_code(self):
        # "Ref:" en formato de propiedad no debe detectarse como codigo
        assert _looks_like_code("Ref: abc-123-def") is False


class TestStripCodeLines:
    def test_only_code_returns_empty(self):
        assert _strip_code_lines("# Tool call: buscar_propiedades") == ""

    def test_preserves_normal_text(self):
        text = "Hola! Buscas renta o compra?"
        assert _strip_code_lines(text) == text

    def test_strips_tool_call_keeps_text(self):
        text = "Buscando opciones para ti...\n# Tool call: buscar_propiedades\n"
        result = _strip_code_lines(text)
        assert "Buscando opciones" in result
        assert "# Tool call" not in result

    def test_strips_print(self):
        text = "Hola\nprint('resultado')\nAdios"
        result = _strip_code_lines(text)
        assert "print" not in result
        assert "Hola" in result
        assert "Adios" in result

    def test_strips_import(self):
        text = "import json\nTexto normal"
        result = _strip_code_lines(text)
        assert "import" not in result
        assert "Texto normal" in result

    def test_strips_code_fences(self):
        text = "```python\nprint('hi')\n```\nTexto final"
        result = _strip_code_lines(text)
        assert "```" not in result
        assert "Texto final" in result

    def test_strips_default_api(self):
        text = "Resultado:\ndefault_api.search()\nFin"
        result = _strip_code_lines(text)
        assert "default_api" not in result

    def test_multiple_code_patterns(self):
        text = "Hola\n# Tool call: buscar\nimport json\nprint(x)\nAdios"
        result = _strip_code_lines(text)
        assert result == "Hola\nAdios"

    def test_strips_tool_function_calls(self):
        text = "buscar_propiedades(operation_type='rent')\nTe busco opciones"
        result = _strip_code_lines(text)
        assert "buscar_propiedades" not in result
        assert "Te busco opciones" in result
