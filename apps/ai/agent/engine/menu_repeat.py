"""El MISMO menú fijo («¿Qué te gustaría hacer? 1️⃣ Agendar
visita 2️⃣ Hablar con un asesor») salía tras cada ficha de una conversación larga y se leía como un
bot. Un asesor ofrece los botones una vez y después conversa: si ese menú fijo ya salió en los
últimos 8 mensajes del asistente, este turno va sin menú (los dinámicos —listado y cupos— sí salen,
porque cambian con cada respuesta).

La API deja en el historial la nota «[menú enviado con este mensaje (nota interna…): A · B]»
(`messaging/menus/resolve.ts`): con ella se sabe qué se ofreció.
"""

from __future__ import annotations

from typing import Any

MARKER = "[menú enviado con este mensaje"
RECENT_ASSISTANT_MESSAGES = 8
FIXED = {"after_property", "closing"}
USER_ROLES = {"user", "client", "customer", "cliente", "lead"}


def recently_offered(messages: list[Any], menus: Any, quick: Any) -> bool:
    """¿El menú fijo de este turno ya salió en los últimos mensajes del asistente?"""
    if quick is None or menus is None or quick.menu not in FIXED:
        return False
    case = getattr(menus.cases, quick.menu, None)
    titles = [o.title for o in (getattr(case, "options", None) or []) if o.title]

    if not titles:
        return False
    seen = 0
    for m in reversed(messages):
        role = str(getattr(m, "role", "")).lower()
        if role in USER_ROLES or role == "system":
            continue
        seen += 1
        text = str(getattr(m, "content", "") or "")
        line = next((ln for ln in text.splitlines() if ln.strip().startswith(MARKER)), "")
        if line and titles[0] in line:
            return True
        if seen >= RECENT_ASSISTANT_MESSAGES:
            break
    return False
