"""Lectura tolerante de los nodos del bloque `assistant_config` (parte del resolvedor).

- `read_nodes`: valida cada nodo por separado. Un campo inválido (p. ej. un valor que contracts no
  tiene) usa SU valor por defecto; solo un nodo entero ilegible usa los del nodo. Siempre con aviso.
- `normalize_nodes`: listas con los nombres de contracts (`app/assistant_vocabulary.py`): traduce
  los alias viejos, quita repetidos, descarta lo desconocido CON aviso y recorta a los topes.
"""

from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from agent.assistant.text import clip
from app.assistant_schemas import (
    MANDATORY_NODES,
    NODE_MODELS,
    EscalationNode,
    HoursNode,
    QualificationNode,
    RulesNode,
    SchedulingNode,
    SearchNode,
    StyleNode,
)
from app.assistant_vocabulary import (
    CARD_FIELDS,
    ESCALATION_ALIASES,
    ESCALATION_REASONS,
    FIXED_ESCALATION_REASONS,
    QUALIFICATION_ALIASES,
    QUALIFICATION_FIELDS,
    SCHEDULING_REQUIRED_ALIASES,
    SCHEDULING_REQUIRED_DATA,
    canonical_list,
)
from app.constants import (
    EXAMPLE_TEXT_MAX_CHARS,
    MAX_CLOSED_DATES,
    MAX_CUSTOM_QUESTIONS,
    MAX_NEVER_SAY,
    MAX_OUT_OF_SCOPE,
    MAX_QUALIFICATION_QUESTIONS,
    MAX_STYLE_EXAMPLES,
    SHORT_TEXT_MAX_CHARS,
)


def short_repr(value: Any) -> str:
    text = repr(value)
    return text if len(text) <= 40 else text[:37] + "..."


def _node(name: str, model: type[Any], value: Any, warnings: list[str]) -> Any:
    data = value if isinstance(value, dict) else {}
    if value is not None and not isinstance(value, dict):
        warnings.append(f"nodes.{name} ilegible (no es un objeto): valores por defecto")
    try:
        return model.model_validate(data)
    except ValidationError as exc:
        bad = sorted({str(e["loc"][0]) for e in exc.errors() if e["loc"]})
    detail = ", ".join(f"{k}={short_repr(data.get(k))}" for k in bad[:4])
    try:
        node = model.model_validate({k: v for k, v in data.items() if k not in bad})
    except ValidationError:
        warnings.append(f"nodes.{name} ilegible ({detail}): valores por defecto")
        return model()
    warnings.append(f"nodes.{name}: valor inválido ({detail}): se usó el valor por defecto")
    return node


def read_nodes(raw: dict[str, Any], warnings: list[str]) -> dict[str, Any]:
    nodes: dict[str, Any] = {}
    for name, model in NODE_MODELS.items():
        node = _node(name, model, raw.get(name), warnings)
        if name in MANDATORY_NODES and not node.enabled:
            warnings.append(f"nodes.{name} es obligatorio: no se puede apagar")
            node = node.model_copy(update={"enabled": True})
        nodes[name] = node
    unknown = sorted(set(raw) - set(NODE_MODELS))
    if unknown:
        warnings.append(f"nodos desconocidos ignorados: {', '.join(unknown)}")
    return nodes


def _qualification(nodes: dict[str, Any], warnings: list[str]) -> None:
    qual: QualificationNode = nodes["qualification"]
    fields = canonical_list(
        [q.field for q in qual.questions],
        QUALIFICATION_FIELDS,
        "qualification.questions",
        warnings,
        QUALIFICATION_ALIASES,
    )
    questions = []
    for q in qual.questions:
        key = QUALIFICATION_ALIASES.get(q.field, q.field)
        if key in fields and all(x.field != key for x in questions):
            questions.append(q.model_copy(update={"field": key}))
    if len(questions) > MAX_QUALIFICATION_QUESTIONS:
        warnings.append(
            f"qualification.questions: se usan las primeras {MAX_QUALIFICATION_QUESTIONS}"
        )
    custom = [
        clip(t, SHORT_TEXT_MAX_CHARS, f"qualification.custom_questions[{i}]", warnings)
        for i, t in enumerate(qual.custom_questions[:MAX_CUSTOM_QUESTIONS])
    ]
    nodes["qualification"] = qual.model_copy(
        update={
            "questions": questions[:MAX_QUALIFICATION_QUESTIONS],
            "custom_questions": [c for c in custom if c],
        }
    )


def _lists(nodes: dict[str, Any], warnings: list[str]) -> None:
    esc: EscalationNode = nodes["escalation"]
    reasons = set(
        canonical_list(
            esc.reasons, ESCALATION_REASONS, "escalation.reasons", warnings, ESCALATION_ALIASES
        )
    )
    reasons |= set(FIXED_ESCALATION_REASONS)  # no se desmarcan
    nodes["escalation"] = esc.model_copy(
        update={"reasons": [r for r in ESCALATION_REASONS if r in reasons]}
    )

    sch: SchedulingNode = nodes["scheduling"]
    required = set(
        canonical_list(
            sch.required_data,
            SCHEDULING_REQUIRED_DATA,
            "scheduling.required_data",
            warnings,
            SCHEDULING_REQUIRED_ALIASES,
        )
    )
    required.add("full_name")  # siempre se pide
    nodes["scheduling"] = sch.model_copy(
        update={"required_data": [r for r in SCHEDULING_REQUIRED_DATA if r in required]}
    )

    search: SearchNode = nodes["search"]
    card = canonical_list(search.card_fields, CARD_FIELDS, "search.card_fields", warnings)
    nodes["search"] = search.model_copy(update={"card_fields": card})


def _texts(nodes: dict[str, Any], warnings: list[str]) -> None:
    rules: RulesNode = nodes["rules"]
    never = [
        n.model_copy(
            update={"text": clip(n.text, SHORT_TEXT_MAX_CHARS, f"rules.never_say[{i}]", warnings)}
        )
        for i, n in enumerate(rules.never_say[:MAX_NEVER_SAY])
    ]
    scope = [
        clip(t, SHORT_TEXT_MAX_CHARS, f"rules.out_of_scope[{i}]", warnings)
        for i, t in enumerate(rules.out_of_scope[:MAX_OUT_OF_SCOPE])
    ]
    if len(rules.never_say) > MAX_NEVER_SAY or len(rules.out_of_scope) > MAX_OUT_OF_SCOPE:
        warnings.append("rules: listas más largas que el tope del contrato, se usan las primeras")
    nodes["rules"] = rules.model_copy(
        update={"never_say": [n for n in never if n.text], "out_of_scope": [s for s in scope if s]}
    )

    style: StyleNode = nodes["style"]
    if style.examples is not None:
        examples = [
            e.model_copy(
                update={
                    "client": clip(
                        e.client, EXAMPLE_TEXT_MAX_CHARS, f"style.examples[{i}].client", warnings
                    ),
                    "assistant": clip(
                        e.assistant,
                        EXAMPLE_TEXT_MAX_CHARS,
                        f"style.examples[{i}].assistant",
                        warnings,
                    ),
                }
            )
            for i, e in enumerate(style.examples[:MAX_STYLE_EXAMPLES])
        ]
        nodes["style"] = style.model_copy(
            update={"examples": [e for e in examples if e.client and e.assistant]}
        )

    hours: HoursNode = nodes["hours"]
    nodes["hours"] = hours.model_copy(
        update={"closed_dates": hours.closed_dates[:MAX_CLOSED_DATES]}
    )


def normalize_nodes(nodes: dict[str, Any], warnings: list[str]) -> None:
    _qualification(nodes, warnings)
    _lists(nodes, warnings)
    _texts(nodes, warnings)
