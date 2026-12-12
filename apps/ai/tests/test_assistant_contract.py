"""Paridad contracts ⇄ servicio de IA en los valores fijos de los nodos del asistente.

Fuente: el JSON Schema que exporta contracts (`assistantRuntimeJsonSchema()`), versionado en
`tests/support/assistant-runtime.schema.json`. Regenerarlo tras cambiar
`packages/contracts/src/assistant/**` (desde la raíz del repo):

    npx tsx apps/ai/scripts/exportar-esquema-asistente.ts

`test_fixture_al_dia_con_contracts` lo compara con contracts cuando hay node y tsx (en el host;
dentro de la imagen de la IA no hay node y se omite). Si contracts agrega un valor (o un campo con
valores fijos) que Python no reconoce, las pruebas de abajo fallan: hay que agregarlo en
`app/assistant_vocabulary.py` (y su etiqueta en la sección del prompt que lo use).
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from conftest import make_payload

from agent.assistant import resolve, resolve_payload
from agent.assistant.sections.qualification import QUESTION_FIELDS
from agent.assistant.sections.scheduling import REQUIRED_LABELS
from agent.assistant.sections.style import ADDRESS, EMOJIS, LENGTH, REGIONAL
from agent.prompts import build_system_instruction
from app.assistant_schemas import NODE_MODELS, AssistantRuntimeIn
from app.assistant_vocabulary import (
    ADDRESS_AS,
    ANSWER_LENGTHS,
    ASSISTANT_TOOLS,
    CONTRACT_ENUMS,
    EMOJI_LEVELS,
    ESCALATION_ALIASES,
    HANDLED_BY_API,
    MEMORY_DEPTHS,
    QUALIFICATION_ALIASES,
    QUALIFICATION_FIELDS,
    REGIONAL_STYLES,
    SCHEDULING_REQUIRED_ALIASES,
    SCHEDULING_REQUIRED_DATA,
    TOOLS_NOT_YET_DECLARED,
)
from app.constants import MEMORY_DEPTH
from tools.declarations import DECLARATIONS

AI_DIR = Path(__file__).resolve().parents[1]
REPO = AI_DIR.parents[1]
FIXTURE = AI_DIR / "tests" / "support" / "assistant-runtime.schema.json"
SCRIPT = "apps/ai/scripts/exportar-esquema-asistente.ts"
SCHEMA: dict[str, Any] = json.loads(FIXTURE.read_text("utf-8"))
NOW = dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC)


def _enums(node: dict[str, Any], path: str = "") -> dict[str, dict[str, Any]]:
    """Ruta → subesquema de cada `enum` del esquema (`[]` = elemento de lista)."""
    found: dict[str, dict[str, Any]] = {}
    if "enum" in node:
        found[path] = node
    for key, sub in node.get("properties", {}).items():
        found |= _enums(sub, f"{path}.{key}" if path else key)
    if isinstance(node.get("items"), dict):
        found |= _enums(node["items"], f"{path}[]")
    for key in ("anyOf", "oneOf", "allOf"):
        for sub in node.get(key, []):
            found |= _enums(sub, path)
    return found


def _sub(path: str) -> dict[str, Any]:
    """Subesquema de una ruta sin `[]` final (p. ej. el de la lista `required_data`)."""
    node = SCHEMA
    for part in path.replace("[]", ".[]").split("."):
        node = node["items"] if part == "[]" else node["properties"][part]
    return node


ENUMS = _enums(SCHEMA)
CASES = [(path, value) for path, sub in ENUMS.items() for value in sub["enum"]]


def _find_tsx() -> Path | None:
    for base in [REPO, *REPO.parents]:
        cli = base / "node_modules" / "tsx" / "dist" / "cli.mjs"
        if cli.is_file():
            return cli
    return None


def test_fixture_al_dia_con_contracts():
    node, tsx = shutil.which("node"), _find_tsx()
    if node is None or tsx is None or not (REPO / "packages" / "contracts").is_dir():
        pytest.skip("sin node/tsx o sin packages/contracts (p. ej. dentro de la imagen de la IA)")
    out = subprocess.run(  # noqa: S603 — rutas propias del repo
        [node, str(tsx), SCRIPT, "--stdout"],
        cwd=REPO,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=180,
        check=False,
    )
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout) == SCHEMA, (
        f"fixture desactualizado: regenerar con npx tsx {SCRIPT}"
    )


def test_el_fixture_trae_los_enums_de_los_nodos():
    # Defensa contra un fixture vacío o con otra forma (la paridad de abajo no probaría nada).
    assert "nodes.scheduling.required_data[]" in ENUMS and len(ENUMS) >= 15


def test_cada_enum_de_contracts_esta_en_el_vocabulario_con_los_mismos_valores():
    assert set(ENUMS) == set(CONTRACT_ENUMS), (
        "rutas con valores fijos distintas entre contracts y app/assistant_vocabulary.py: "
        f"solo en contracts {sorted(set(ENUMS) - set(CONTRACT_ENUMS))}, "
        f"solo en Python {sorted(set(CONTRACT_ENUMS) - set(ENUMS))}"
    )
    for path, sub in ENUMS.items():
        assert tuple(sub["enum"]) == CONTRACT_ENUMS[path], path
    assert set(CONTRACT_ENUMS) >= HANDLED_BY_API


def _block(path: str, value: str) -> dict[str, Any]:
    if path == "version.mode":
        return {"version": {"mode": value}}
    if path == "tools[]":
        return {"tools": [value]}
    _, node, field = path.split(".", 2)
    if field == "questions[].field":
        return {"nodes": {node: {"questions": [{"field": value}]}}}
    if field.endswith("[]"):
        return {"nodes": {node: {field[:-2]: [value]}}}
    return {"nodes": {node: {field: value}}}


def _resolved(a: Any, path: str) -> list[Any]:
    if path == "version.mode":
        return [a.version.mode]
    if path == "tools[]":
        return a.tools
    _, node, field = path.split(".", 2)
    obj = getattr(a, node)
    if field == "questions[].field":
        return [q.field for q in obj.questions]
    value = getattr(obj, field.removesuffix("[]"))
    return value if isinstance(value, list) else [value]


def _resolve(block: dict[str, Any]) -> Any:
    return resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        catalog_url="https://app.test/p/demo/propiedades",
        block=AssistantRuntimeIn.model_validate(block),
    )


def _prompt(a: Any) -> str:
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context="Horario de la oficina",
        now=NOW,
        assistant=a,
    )


@pytest.mark.parametrize(("path", "value"), CASES, ids=[f"{p}={v}" for p, v in CASES])
def test_python_reconoce_cada_valor_de_contracts(path, value):
    """Cada valor de contracts llega sin aviso, se conserva y el prompt se arma con él."""
    a = _resolve(_block(path, value))
    assert a.warnings == []
    if path == "tools[]" and value in TOOLS_NOT_YET_DECLARED:
        assert value not in a.tools  # reconocida, sin declaración al modelo todavía
    else:
        assert value in _resolved(a, path)
    assert _prompt(a)


def test_valores_por_defecto_iguales_a_contracts():
    for path in CONTRACT_ENUMS:
        if not path.startswith("nodes."):
            continue
        _, node, field = path.split(".", 2)
        prop = field.split("[]")[0]
        model = NODE_MODELS[node]
        if prop not in model.model_fields:
            continue
        default = _sub(f"nodes.{node}.{prop}").get("default")
        assert default is not None, path
        ours = model().model_dump()[prop]
        assert ours == default, f"{path}: Python {ours!r} ≠ contracts {default!r}"


def test_herramientas_declaradas_y_de_contracts_coinciden():
    declared = {d["name"] for d in DECLARATIONS}
    assert declared <= set(ASSISTANT_TOOLS)
    assert set(ASSISTANT_TOOLS) == declared | TOOLS_NOT_YET_DECLARED
    assert not declared & TOOLS_NOT_YET_DECLARED


def test_cada_valor_tiene_su_etiqueta_en_el_prompt():
    assert tuple(QUESTION_FIELDS) == QUALIFICATION_FIELDS
    assert tuple(REQUIRED_LABELS) == SCHEDULING_REQUIRED_DATA
    assert tuple(ADDRESS) == ADDRESS_AS and tuple(EMOJIS) == EMOJI_LEVELS
    assert tuple(REGIONAL) == REGIONAL_STYLES and tuple(LENGTH) == ANSWER_LENGTHS
    assert tuple(MEMORY_DEPTH) == MEMORY_DEPTHS


def test_los_alias_no_pisan_nombres_de_contracts():
    for aliases, path in (
        (QUALIFICATION_ALIASES, "nodes.qualification.questions[].field"),
        (SCHEDULING_REQUIRED_ALIASES, "nodes.scheduling.required_data[]"),
        (ESCALATION_ALIASES, "nodes.escalation.reasons[]"),
    ):
        assert not set(aliases) & set(CONTRACT_ENUMS[path])
        assert set(aliases.values()) <= set(CONTRACT_ENUMS[path])


# ------------------------------------------------------------------ cédula antes de la visita


def test_configuracion_de_contracts_exige_la_cedula_antes_de_agendar():
    """El hallazgo: con `full_name`/`document_id` la IA dejaba de pedir la cédula."""
    a = _resolve({"nodes": {"scheduling": {"required_data": ["full_name", "document_id"]}}})
    assert a.scheduling.required_data == ["full_name", "document_id"] and a.warnings == []
    p = _prompt(a)
    assert "nombre completo y número de cédula" in p and "Valida la cédula" in p
    todos = _resolve({"nodes": {"scheduling": {"required_data": list(SCHEDULING_REQUIRED_DATA)}}})
    assert "cuántas personas van y correo electrónico" in _prompt(todos)


def test_sin_cedula_configurada_no_la_pide():
    a = _resolve({"nodes": {"scheduling": {"required_data": ["full_name"]}}})
    assert "Valida la cédula" not in _prompt(a)


def test_nombres_viejos_se_aceptan_como_alias():
    a = _resolve(
        {
            "nodes": {
                "scheduling": {"required_data": ["name", "id_number", "visitors", "email"]},
                "qualification": {"questions": [{"field": "move_date", "required": True}]},
                "escalation": {"reasons": ["human_request", "upset", "financing"]},
            }
        }
    )
    assert a.warnings == []
    assert a.scheduling.required_data == list(SCHEDULING_REQUIRED_DATA)
    assert [q.field for q in a.qualification.questions] == ["move_in_date"]
    assert {"asks_for_human", "upset_client", "financing"} <= set(a.escalation.reasons)
    assert "fecha de mudanza (obligatorio)" in _prompt(a)


def test_valor_desconocido_queda_en_warnings_y_en_el_log(caplog):
    block = {
        "version": {"id": "v9", "number": 9, "mode": "beta"},
        "tools": ["buscar_propiedades", "teletransportar"],
        "nodes": {
            "scheduling": {"required_data": ["full_name", "passport"]},
            "qualification": {"questions": [{"field": "zodiac_sign"}]},
            "escalation": {"reasons": ["boredom"]},
            "search": {"card_fields": ["price", "views"]},
            "style": {"emojis": "lots"},
        },
    }
    with caplog.at_level(logging.WARNING, logger="agent.assistant.runtime"):
        a = resolve_payload(make_payload(assistant_config=block))
    joined = " ".join(a.warnings)
    for raw in ("passport", "zodiac_sign", "boredom", "views", "teletransportar", "lots", "beta"):
        assert raw in joined, raw
    assert a.style.emojis == "few"  # solo ese campo vuelve a su valor por defecto
    assert a.search.card_fields == ["price"] and a.scheduling.required_data == ["full_name"]
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "passport" in logged and "version=9" in logged
