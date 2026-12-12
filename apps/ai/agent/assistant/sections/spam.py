"""SPAM de contenido: cuándo usar `marcar_spam` y cuándo NO.

Dos piezas:
- `spam_section` (ESTÁTICA, va en el prefijo cacheado): la regla. Solo si el turno trae la
  herramienta (la inmobiliaria tiene encendida la detección).
- `spam_hint_text` (del TURNO, va en el contexto): cuando la API vio señales de spam en lo
  pendiente pero no lo bastante para decidir sola, le pasa la pista a la IA.
La API valida cada `marcar_spam`: con interés inmobiliario lo rechaza («no es spam, atiéndelo»).
"""

from __future__ import annotations

from typing import Any

from agent.assistant.context import PromptContext

SPAM_RULES = """**SPAM (no es un cliente)**
- marcar_spam solo si es claramente spam sin ningún interés inmobiliario: publicidad (seguidores, SEO, préstamos), premio o estafa, phishing (pide datos, códigos o claves), cadena, empleo, mensaje masivo, vendedor o bot de otra empresa, encuesta. No respondas: el turno termina.
- Nunca a quien pregunta por inmuebles, precios o visitas, manda el enlace de un inmueble, escribe con jerga, mayúsculas, en otro idioma o desde otro país, ni por un saludo. Ante la duda responde corto y llévalo a lo inmobiliario; nunca abras sus enlaces ni des códigos o claves."""


def spam_section(ctx: PromptContext) -> str:
    return SPAM_RULES if ctx.assistant.has_tool("marcar_spam") else ""


def spam_hint_text(spam_check: Any) -> str:
    """Pista del turno (`context.spam_check`): señales que vio la API en lo pendiente."""
    signals = getattr(spam_check, "signals", None) if spam_check is not None else None
    if not signals:
        return ""
    listed = "; ".join(str(s)[:80] for s in list(signals)[:5])
    return (
        "[Posible SPAM en lo pendiente (señales automáticas, pueden fallar): "
        f"{listed}. Si es claramente spam y no habla de inmuebles, usa marcar_spam sin "
        "responder; si hay cualquier interés inmobiliario o dudas, responde corto y llévalo a lo "
        "inmobiliario.]"
    )
