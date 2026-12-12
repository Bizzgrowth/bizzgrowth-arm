"""Las referencias internas (P1, L1, A1, E1, U1, O1) nunca llegan a la persona.

Las referencias cortas solo viajan entre la API y la IA (para que la IA no maneje ids). En el texto
que ve la persona salen el título del apartamento, el nombre del cliente, la cita, la escalación…
El prompt ya lo pide; esto es la red de seguridad sobre la SALIDA del modelo (la API tiene otra,
`apps/api/src/modules/copilot/humanize.ts`).

  «hay varios de 3 habitaciones (P1, P3)»  → «hay varios de 3 habitaciones (Apto 101, Apto 303)»
  «Camila (L1) está interesada»            → «Camila está interesada»
  «la A1 es a las 10»                      → «la cita de Laura (8/12/2026, 10:00 a. m.) es a las 10»
"""

from __future__ import annotations

import re
from typing import Any

from app.copilot_schemas import CopilotRunIn

REF_RE = re.compile(r"\b([PLAEUO])(\d{1,3})\b")
# «(P1)», «(P1, P3 y P5)», «(L1/L2)»: un grupo de referencias entre paréntesis.
GROUP_RE = re.compile(
    r"\s*\(\s*([PLAEUO]\d{1,3}(?:\s*(?:,|/|\by\b|\be\b)\s*[PLAEUO]\d{1,3})*)\s*\)"
)
# Una referencia suelta, con el paréntesis que la acompañe («P2 (Torre Arrayanes)»).
BARE_RE = re.compile(r"\b([PLAEUO]\d{1,3})\b(\s*\(([^()]{1,60})\))?")
URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)


def _s(v: Any) -> str:
    return str(v).strip() if isinstance(v, str | int | float) and str(v).strip() else ""


def ref_names(p: CopilotRunIn) -> dict[str, str]:
    """Referencia → cómo se le dice a la persona (con los datos que la API mandó)."""
    names: dict[str, str] = {}
    for r in p.properties:
        names[_s(r.get("ref"))] = _s(r.get("title")) or _s(r.get("code")) or "el apartamento"
    for r in p.leads:
        names[_s(r.get("ref"))] = _s(r.get("name")) or "el cliente"
    for r in p.team:
        names[_s(r.get("ref"))] = _s(r.get("name")) or "alguien del equipo"
    for r in p.owners:
        names[_s(r.get("ref"))] = _s(r.get("name")) or "el propietario"
    for r in p.escalations:
        ticket = _s(r.get("ticket"))
        names[_s(r.get("ref"))] = f"la escalación {ticket}" if ticket else "la escalación"
    for r in p.appointments:
        who = names.get(_s(r.get("lead")), "")
        when = _s(r.get("when"))
        label = f"la cita de {who}" if who else "la cita"
        names[_s(r.get("ref"))] = f"{label} ({when})" if when else label
    names.pop("", None)
    return names


def _humanize_plain(text: str, names: dict[str, str]) -> str:
    def group(m: re.Match[str]) -> str:
        refs = REF_RE.findall(m.group(1))
        labels = [names.get(f"{a}{b}") for a, b in refs]
        if not all(labels):
            return m.group(0)  # alguna no es una referencia conocida: no se toca
        # «Camila (L1)», «el Penthouse 501 (P4)» → sin el paréntesis: ya está nombrado justo antes.
        if len(labels) == 1 and _named_before(m.string[: m.start()], str(labels[0])):
            return ""
        return " (" + ", ".join(str(x) for x in labels) + ")"

    def bare(m: re.Match[str]) -> str:
        label = names.get(m.group(1))
        if not label:
            return m.group(0)
        before = m.string[: m.start()]
        first = label.split()[0].lower() if label.split() else ""
        # «el apartamento P2» → «el apartamento 204 Torre Arrayanes» (no «apartamento Apartamento»).
        if first and len(label.split()) > 1 and before.lower().endswith(f"{first} "):
            label = label.split(maxsplit=1)[1]
        tail = m.group(2) or ""
        # «P2 (Torre Arrayanes)» → sin repetir entre paréntesis lo que ya dice el nombre.
        if m.group(3) and m.group(3).strip().lower() in label.lower():
            tail = ""
        return label + tail

    text = GROUP_RE.sub(group, text)
    return BARE_RE.sub(bare, text)


def _named_before(before: str, label: str) -> bool:
    """¿Lo que va justo antes ya nombra eso? (el nombre completo, su número o sus dos primeras
    palabras)."""
    b = before.rstrip().lower()
    lab = label.lower()
    if b.endswith(lab):
        return True
    if any(re.search(rf"\b{n}\b", b[-30:]) for n in re.findall(r"\d{2,}", lab)):
        return True
    words = lab.split()
    return len(words) >= 2 and " ".join(words[:2]) in b[-40:]


def humanize_refs(text: str | None, names: dict[str, str]) -> str | None:
    """Reemplaza las referencias conocidas por nombres (sin tocar las URL)."""
    if not text or not names or not REF_RE.search(text):
        return text
    out: list[str] = []
    last = 0
    for m in URL_RE.finditer(text):
        out.append(_humanize_plain(text[last : m.start()], names))
        out.append(m.group(0))
        last = m.end()
    out.append(_humanize_plain(text[last:], names))
    return "".join(out)
