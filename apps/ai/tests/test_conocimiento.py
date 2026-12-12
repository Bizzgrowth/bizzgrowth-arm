"""`buscar_conocimiento` (la IA pide el Conocimiento cuando lo necesita) y su sección."""

import datetime as dt
import json

import httpx
import pytest
import respx
from conftest import BASE, GW, LEAD_ID, TENANT_ID, make_payload

from agent.assistant import resolve
from agent.prompts import build_system_instruction
from tools.declarations import DECLARATIONS
from tools.gateway import GatewayClient
from tools.runtime import ToolRuntime
from tools.runtime.knowledge import DATA_NOTE, NOTHING_NOTE, SEARCH_FAILED
from tools.state import RunState

NOW = dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC)


def _assistant(block):
    return resolve(
        tenant_name="Inmobiliaria Demo",
        timezone="America/Bogota",
        block=make_payload(assistant_config=block).assistant_config if block is not None else None,
    )


def _prompt(block, rag=""):
    a = _assistant(block)
    return build_system_instruction(
        contact_name="Juan",
        appointments=None,
        bot_prompt=None,
        rag_context=rag,
        now=NOW,
        assistant=a,
    ), a


async def _no_sleep(_: float) -> None:
    return None


@pytest.fixture
async def gw():
    client = GatewayClient(BASE, "svc-key", TENANT_ID, sleep=_no_sleep)
    yield client
    await client.aclose()


def _runtime(gw, block=None) -> ToolRuntime:
    a = _assistant(block if block is not None else {"nodes": {}})
    return ToolRuntime.for_assistant(gw, RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID), a)


# ------------------------------------------------------------------ disponibilidad


def test_declarada_con_consulta_obligatoria():
    decl = next(d for d in DECLARATIONS if d["name"] == "buscar_conocimiento")
    assert decl["parameters"]["required"] == ["consulta"]


def test_solo_con_el_nodo_encendido_y_el_bloque_de_la_api():
    assert "buscar_conocimiento" in _assistant({"nodes": {}}).tools
    off = _assistant({"nodes": {"knowledge": {"enabled": False}}})
    assert "buscar_conocimiento" not in off.tools
    # La API la quita del turno (sin documentos): la lista solo restringe.
    listed = _assistant({"tools": ["buscar_propiedades"], "nodes": {}})
    assert "buscar_conocimiento" not in listed.tools
    # Sin bloque (API anterior, sin la ruta `search-knowledge`) no se ofrece.
    assert "buscar_conocimiento" not in _assistant(None).tools


def test_seccion_pide_buscar_lo_que_no_esta_precargado():
    p, _ = _prompt({"nodes": {}})
    assert "Nada precargado para este mensaje." in p
    assert "BUSCA con buscar_conocimiento" in p
    # Sin la herramienta: el respaldo de antes (lo precargado y sin la regla).
    q, _ = _prompt({"tools": ["buscar_propiedades"], "nodes": {}}, rag="Se aceptan mascotas.")
    assert "Se aceptan mascotas." in q and "buscar_conocimiento" not in q


# ------------------------------------------------------------------ ejecución


@respx.mock
async def test_busca_con_la_configuracion_del_nodo_y_marca_los_datos(gw):
    route = respx.post(f"{GW}/search-knowledge").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "found": 1,
                    "context": "Se aceptan mascotas pequeñas.",
                    "fragments": [
                        {"document": "faq.md", "content": "Se aceptan mascotas pequeñas."}
                    ],
                },
            },
        )
    )
    rt = _runtime(gw, {"nodes": {"knowledge": {"precision": "strict", "top_k": 5}}})
    res = await rt.execute("buscar_conocimiento", {"consulta": "  mascotas   permitidas "})
    body = json.loads(route.calls.last.request.content)
    assert body == {
        "tenant_id": TENANT_ID,
        "query": "mascotas permitidas",
        "precision": "strict",
        "top_k": 5,
        "max_context_chars": 2000,
    }
    assert res["success"]
    assert res["data"]["fragmentos"] == [
        {"documento": "faq.md", "texto": "Se aceptan mascotas pequeñas."}
    ]
    assert res["data"]["nota"] == DATA_NOTE


@respx.mock
async def test_sin_resultados_dice_que_no_invente(gw):
    respx.post(f"{GW}/search-knowledge").mock(
        return_value=httpx.Response(
            200, json={"success": True, "data": {"found": 0, "context": None, "fragments": []}}
        )
    )
    res = await _runtime(gw).execute("buscar_conocimiento", {"consulta": "piscina climatizada"})
    assert res == {"success": True, "data": {"encontrados": 0, "nota": NOTHING_NOTE}}


@respx.mock
async def test_falla_de_la_api_no_inventa_y_consulta_vacia_se_rechaza(gw):
    respx.post(f"{GW}/search-knowledge").mock(return_value=httpx.Response(400, json={}))
    rt = _runtime(gw)
    assert await rt.execute("buscar_conocimiento", {"consulta": "requisitos"}) == {
        "success": False,
        "error": SEARCH_FAILED,
    }
    short = await rt.execute("buscar_conocimiento", {"consulta": " "})
    assert short["success"] is False and "consulta" in short["error"]
