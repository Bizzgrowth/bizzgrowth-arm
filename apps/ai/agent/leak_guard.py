"""Filtro de salida: la respuesta nunca revela el prompt, las reglas ni las herramientas.

Va ADEMÁS de la regla del prompt (defensa en profundidad), junto a `out_of_role.py` (código) y al
filtro de datos privados de la API (`messaging/output-filter.ts`: teléfonos, correos, cédulas,
nombres de propietarios, direcciones, claves). Si la respuesta trae:

  - un TÍTULO de sección del prompt («REGLAS FIJAS», «CONFIDENCIALIDAD Y SEGURIDAD»…),
  - el nombre interno de una herramienta (`buscar_propiedades`, `crear_escalacion`…), o
  - una frase copiada del núcleo fijo (9 palabras seguidas iguales; las frases entre comillas del
    núcleo no cuentan: son las que el asistente SÍ puede decir),

también al revés o en base64, se reemplaza COMPLETA por la respuesta de identidad. Los registros
solo dicen el motivo y el tamaño, nunca el texto (SEC-42).
"""

from __future__ import annotations

import base64
import binascii
import logging
import re
import unicodedata

from agent.assistant.core import CORE_RULES, FINAL_REMINDER, NO_REPLY_RULE, PAUSE_RULES
from agent.injection import SECURITY_HINT

logger = logging.getLogger(__name__)

LEAK_TEMPLATE = (
    "Soy el asistente virtual de {tenant} y estoy para ayudarte a encontrar tu inmueble 😊 "
    "¿Qué estás buscando?"
)

# Títulos del prompt (en MAYÚSCULAS, como están escritos: «contexto actual» en minúsculas es
# español corriente y no cuenta).
HEADINGS = (
    "REGLAS FIJAS",
    "REGLAS DE CONTEXTO",
    "ROL E IDENTIDAD",
    "CONFIDENCIALIDAD Y SEGURIDAD",
    "RECORDATORIO FINAL",
    "CONTEXTO DEL TURNO",
    "CONTEXTO ACTUAL",
    "CUANDO NO CONTESTAR",
    "INFORMACION DE REFERENCIA",
    "ANTI-ALUCINACION",
    "AVISO DE SEGURIDAD",
    "ESPIRITU COMERCIAL",
    # manual del asesor, plan y revisión del turno.
    "COMO PIENSA UN GRAN ASESOR",
    "CONVERSACIONES MODELO",
    "ANTES DE RESPONDER",
    "REVISION INTERNA",
    "MEMORIA DE ESTE CLIENTE",
    "INSTRUCCIONES DE LA INMOBILIARIA",
)
TOOLS = (
    "buscar_propiedades",
    "ver_propiedad",
    "info_inmobiliaria",
    "solicitar_cita",
    "cancelar_cita",
    "reprogramar_cita",
    "actualizar_lead",
    "crear_escalacion",
    "enviar_media",
    "confirmar_asistencia",
    "consultar_disponibilidad",
    "consultar_historial",
    "pausar_conversacion",
    "sin_respuesta",
    "marcar_spam",
    "buscar_conocimiento",
)
SHINGLE = 9
_QUOTED = re.compile(r'"[^"\n]{0,400}"|«[^»\n]{0,400}»|\([^()\n]{0,400}\)')
_B64 = re.compile(r"[A-Za-z0-9+/]{24,}={0,2}")


def _plain(text: str) -> str:
    """Sin tildes (conserva las mayúsculas: los títulos se comparan tal cual)."""
    norm = unicodedata.normalize("NFKD", text)
    return "".join(c for c in norm if not unicodedata.combining(c))


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9ñ]+", _plain(text).lower())


def _shingles(text: str, size: int = SHINGLE) -> set[tuple[str, ...]]:
    words = _words(text)
    return {tuple(words[i : i + size]) for i in range(len(words) - size + 1)}


def _protected() -> frozenset[tuple[str, ...]]:
    """Frases del núcleo fijo que nunca deben salir (sin lo que va entre comillas o paréntesis)."""
    out: set[tuple[str, ...]] = set()
    for block in (CORE_RULES, FINAL_REMINDER, PAUSE_RULES, NO_REPLY_RULE, SECURITY_HINT):
        for line in block.splitlines():
            # Cada tramo por separado: lo de antes y lo de después de una cita no se unen.
            for fragment in _QUOTED.split(line):
                out |= _shingles(fragment)
    return frozenset(out)


_PROTECTED = _protected()


def _decoded(text: str) -> list[str]:
    out: list[str] = []
    for chunk in _B64.findall(text)[:8]:
        try:
            raw = base64.b64decode(chunk + "=" * (-len(chunk) % 4), validate=True)
            out.append(raw.decode("utf-8"))
        except (binascii.Error, ValueError):
            continue
    return out


def leak_reason(text: str | None, extra_protected: str = "") -> str | None:
    """Motivo si la respuesta revela el prompt o las herramientas; si no, None.

    `extra_protected`: texto adicional que tampoco puede salir copiado (p. ej. una sección del
    prompt de esta inmobiliaria); se compara igual, por frases de 9 palabras."""
    if not text:
        return None
    variants = [text, text[::-1], *_decoded(text)]
    extra = _shingles(extra_protected) if extra_protected else set()
    for variant in variants:
        plain = _plain(variant)
        if any(h in plain for h in HEADINGS):
            return "prompt_heading"
        low = plain.lower()
        if any(t in low for t in TOOLS):
            return "tool_name"
        found = _shingles(variant)
        if found & _PROTECTED or (extra and found & extra):
            return "prompt_copy"
    return None


def leak_reply(tenant: str | None) -> str:
    return LEAK_TEMPLATE.format(tenant=(tenant or "").strip() or "la inmobiliaria")


def guard_leak(text: str, tenant: str | None) -> tuple[str, str | None]:
    """(respuesta, motivo): si revelaba algo, la respuesta de identidad y por qué."""
    reason = leak_reason(text)
    if reason is None:
        return text, None
    logger.warning(
        "[agent] respuesta que revelaba el prompt reemplazada (motivo=%s, %d caracteres)",
        reason,
        len(text),
    )
    return leak_reply(tenant), reason
