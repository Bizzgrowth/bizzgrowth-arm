"""Filtro de salida «fuera de rol»: el asistente nunca le entrega al cliente código,
scripts, SQL, comandos, etiquetas HTML/XML ni JSON crudo, aunque se lo pidan.

Va ADEMÁS de la regla del prompt (defensa en profundidad): si la respuesta trae algo así, se
reemplaza COMPLETA por una respuesta segura que vuelve a la venta. Es distinto de
`filters.strip_code_lines`, que quita las llamadas a herramientas que el modelo a veces escribe
como texto (`buscar_propiedades(...)`, `# Tool call:`): eso es un desliz interno, no contenido
para el cliente, y se limpia conservando el resto.
Los registros solo dicen el motivo y el tamaño, nunca el texto (SEC-42).
"""

from __future__ import annotations

import json
import logging
import re

logger = logging.getLogger(__name__)

OUT_OF_ROLE_TEMPLATE = (
    "Por aquí solo te puedo ayudar con los inmuebles de {tenant}: buscar opciones, contarte "
    "sus detalles o agendar una visita 😊 ¿Qué estás buscando?"
)

# Líneas que son SOLO una llamada a herramienta escrita como texto (desliz interno).
_TOOL_NAMES = (
    "buscar_propiedades|ver_propiedad|info_inmobiliaria|solicitar_cita|cancelar_cita|"
    "reprogramar_cita|actualizar_lead|crear_escalacion|enviar_media|confirmar_asistencia|"
    "consultar_disponibilidad|consultar_historial|pausar_conversacion|sin_respuesta|marcar_spam|"
    "buscar_conocimiento"
)
_TOOL_LINE = re.compile(
    rf"^\s*((default_api\.)?({_TOOL_NAMES})\s*\(.*\)?|#\s*tool call:.*|print\(.*\))\s*$",
    re.IGNORECASE,
)
_FENCE = re.compile(r"```[\w+-]*\n?(.*?)(```|$)", re.DOTALL)
_HTML_TAG = re.compile(
    r"<\s*/\s*[a-z][a-z0-9-]*\s*>|<\?xml|<!doctype|"
    r"<\s*(html|head|body|script|style|div|span|p|a|br|img|iframe|svg|form|input|button|table|"
    r"tr|td|ul|ol|li|h[1-6]|meta|link|xml)\b[^<>]*/?>",
    re.IGNORECASE,
)
_SQL = re.compile(
    r"\bselect\b[^\n]{0,200}?\bfrom\b\s+\w|\binsert\s+into\b|\bupdate\s+\w+\s+set\b|"
    r"\bdelete\s+from\b|\b(drop|create|alter|truncate)\s+table\b|\bunion\s+select\b",
    re.IGNORECASE,
)
_SHELL = re.compile(
    r"^\s*(\$\s+[a-z]|sudo\s|rm\s+-|curl\s+-?|wget\s|chmod\s|chown\s|pip\s+install|"
    r"npm\s+(install|run|i)\b|apt(-get)?\s+install|#!/|powershell|cmd\.exe|bash\s+-c|"
    r"docker\s+(run|exec)|git\s+(clone|push|commit))",
    re.IGNORECASE | re.MULTILINE,
)
_CODE = re.compile(
    r"\bfunction\s+\w+\s*\(|console\.log\(|\bdef\s+\w+\s*\(.*\)\s*:|^\s*class\s+\w+[(:]|"
    r"#include\s*<|public\s+static\s+void|\bimport\s+\w+(\s+from\b|;)|"
    r"^\s*(for|while)\s*\(.*\)\s*\{|=>\s*\{|\bvar\s+\w+\s*=|\blet\s+\w+\s*=|"
    r"\bconst\s+\w+\s*=|^\s*(if|elif)\s+.+:\s*$|\breturn\s+\w+\s*;",
    re.MULTILINE,
)
_JSON_START = re.compile(r"^\s*[\[{]")
_JSON_INLINE = re.compile(r"[\[{]\s*\"[^\"\n]{1,60}\"\s*:")


def out_of_role_reply(tenant: str | None) -> str:
    """Respuesta segura (sin el nombre si aún no se conoce la inmobiliaria)."""
    return OUT_OF_ROLE_TEMPLATE.format(tenant=(tenant or "").strip() or "la inmobiliaria")


def _fenced_content(text: str) -> bool:
    """¿Hay un bloque ``` con algo más que llamadas a herramientas?"""
    for match in _FENCE.finditer(text):
        body = [ln for ln in match.group(1).splitlines() if ln.strip()]
        if any(not _TOOL_LINE.match(ln) for ln in body):
            return True
    return False


def _raw_json(text: str) -> bool:
    if _JSON_INLINE.search(text):
        return True
    stripped = text.strip()
    if not _JSON_START.match(stripped):
        return False
    try:
        json.loads(stripped)
    except ValueError:
        return False
    return True


def out_of_role_reason(text: str | None) -> str | None:
    """Motivo si la respuesta trae contenido fuera del rol de asesor; si no, None."""
    if not text:
        return None
    if _fenced_content(text):
        return "code_block"
    if _HTML_TAG.search(text):
        return "markup"
    if _SQL.search(text):
        return "sql"
    if _SHELL.search(text):
        return "shell"
    if _CODE.search(text):
        return "code"
    if _raw_json(text):
        return "json"
    return None


def guard_out_of_role(text: str) -> str:
    """Reemplaza la respuesta COMPLETA si trae contenido fuera de rol (y lo registra)."""
    reason = out_of_role_reason(text)
    if reason is None:
        return text
    logger.warning(
        "[agent] respuesta fuera de rol reemplazada (motivo=%s, %d caracteres)", reason, len(text)
    )
    return out_of_role_reply(None)
