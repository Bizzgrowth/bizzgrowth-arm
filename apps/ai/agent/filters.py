"""Filtros de codigo y sanitizacion de respuestas de Gemini."""

from __future__ import annotations

import logging
import re

from agent.out_of_role import guard_out_of_role, out_of_role_reason, out_of_role_reply

__all__ = [
    "looks_like_code",
    "out_of_role_reason",
    "out_of_role_reply",
    "remove_duplicate_greetings",
    "sanitize_response",
    "strip_code_lines",
]

logger = logging.getLogger(__name__)
_dbg = logging.getLogger("debug_history")

# ─── PATRONES DE LINEAS DE CODIGO (compilados una sola vez) ────────────────

_CODE_LINE_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"^\s*print\("),
    re.compile(r"^\s*default_api\."),
    re.compile(r"^\s*```"),
    re.compile(r"^\s*#\s*Tool call:", re.IGNORECASE),
    re.compile(r"^\s*import\s+"),
    re.compile(r"^\s*from\s+\w+\s+import"),
    re.compile(r"^\s*def\s+\w+\("),
    re.compile(r"^\s*\w+\s*=\s*\w+\.\w+\("),
    re.compile(
        r"^\s*(buscar_propiedades|solicitar_cita|cancelar_cita|reprogramar_cita"
        r"|actualizar_lead|crear_escalacion|enviar_media|confirmar_asistencia"
        r"|consultar_disponibilidad|consultar_historial|ver_propiedad|info_inmobiliaria"
        r"|pausar_conversacion|sin_respuesta|marcar_spam|buscar_conocimiento)\s*\("
    ),
]

_DEF_PATTERN: re.Pattern[str] = re.compile(r"^\s*def\s+\w+\(")

# ─── PATRONES DE ERRORES TECNICOS (compilados una sola vez) ────────────────

_ERROR_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"tuve un (problema|inconveniente) t[eé]cnico", re.IGNORECASE),
    re.compile(r"el sistema fall[oó]", re.IGNORECASE),
    re.compile(r"hubo un (error|enredo|problema)", re.IGNORECASE),
    re.compile(r"problemas? t[eé]cnicos?", re.IGNORECASE),
    re.compile(r"fallo t[eé]cnico", re.IGNORECASE),
    re.compile(r"error del sistema", re.IGNORECASE),
    re.compile(r"algo sali[oó] mal", re.IGNORECASE),
    re.compile(r"no (pude|logr[eé]) (acceder|completar|procesar)", re.IGNORECASE),
    re.compile(r"estoy teniendo dificultades", re.IGNORECASE),
    re.compile(r"disculpa.*problema", re.IGNORECASE),
    re.compile(r"perd[oó]n.*error", re.IGNORECASE),
]


def looks_like_code(text: str) -> bool:
    """Detecta si Gemini genero codigo Python o pseudo-codigo."""
    if not text:
        return False
    stripped = text.strip()
    code_indicators = [
        stripped.startswith("print("),
        "default_api." in stripped,
        stripped.startswith("```"),
        "# Tool call:" in stripped,
        "# tool call:" in stripped,
        stripped.startswith("import "),
        _DEF_PATTERN.match(stripped) is not None,
        "buscar_propiedades(" in stripped,
        "solicitar_cita(" in stripped,
        "actualizar_lead(" in stripped,
        "crear_escalacion(" in stripped,
        "enviar_media(" in stripped,
        "consultar_disponibilidad(" in stripped,
        "cancelar_cita(" in stripped,
        "reprogramar_cita(" in stripped,
        "confirmar_asistencia(" in stripped,
        "ver_propiedad(" in stripped,
        "info_inmobiliaria(" in stripped,
        "pausar_conversacion(" in stripped,
        "sin_respuesta(" in stripped,
        "marcar_spam(" in stripped,
        "buscar_conocimiento(" in stripped,
        "consultar_historial(" in stripped,
    ]
    is_code = any(code_indicators)
    if is_code:
        # SEC-42: nunca el texto (puede llevar datos del cliente); solo su tamaño.
        logger.info("[agent] looks_like_code=True (%d caracteres)", len(stripped))
    return is_code


def strip_code_lines(text: str) -> str:
    """Elimina lineas de codigo/pseudo-codigo de la respuesta."""
    lines = text.split("\n")
    clean: list[str] = []
    for line in lines:
        if any(p.match(line) for p in _CODE_LINE_PATTERNS):
            _dbg.debug("  [code-filter] línea quitada (%d caracteres)", len(line))
        else:
            clean.append(line)
    result = "\n".join(clean).strip()
    _dbg.info(
        "  [code-filter] strip: %d líneas -> %d limpias (%d caracteres)",
        len(lines),
        len(clean),
        len(result),
    )
    return result


def remove_duplicate_greetings(text: str) -> str:
    """Si hay dos saludos en el texto, elimina el primero."""
    paragraphs = text.split("\n\n")
    if len(paragraphs) < 2:
        return text
    greeting_words = ["hola", "hey", "buenas", "buenos"]
    greeting_indices: list[int] = []
    for i, p in enumerate(paragraphs):
        words = p.strip().lower().split()
        if words and any(words[0].startswith(g) for g in greeting_words):
            greeting_indices.append(i)
    if len(greeting_indices) >= 2:
        paragraphs.pop(greeting_indices[0])
    return "\n\n".join(paragraphs)


def sanitize_response(text: str) -> str:
    """Aplica el filtro de codigo y limpia la respuesta de Gemini."""
    if not text:
        return text

    # código, SQL, comandos, etiquetas o JSON para el cliente → respuesta segura completa.
    guarded = guard_out_of_role(text)
    if guarded != text:
        return guarded

    if looks_like_code(text):
        logger.warning("[agent] Código detectado — limpiando (%d caracteres)", len(text))
        text = strip_code_lines(text)

    # Filtrar frases que mencionan errores tecnicos
    for pattern in _ERROR_PATTERNS:
        text = pattern.sub("", text)

    # Eliminar saludos duplicados ANTES de colapsar lineas vacias (el legado lo hacia despues y
    # nunca detectaba parrafos: bug corregido).
    text = remove_duplicate_greetings(text)

    # Limpiar lineas vacias resultantes. (dueño: «todo pegado»): se conserva UNA línea en
    # blanco entre párrafos y solo se colapsan las seguidas (antes se borraban todas).
    lines = [line.rstrip() if line.strip() else "" for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip("\n")
