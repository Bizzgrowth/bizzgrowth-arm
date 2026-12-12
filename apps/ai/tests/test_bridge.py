"""Proveedor puente (AI_PROVIDER=bridge): formato de petición/respuesta, timeout y bloqueo en prod."""

import asyncio
import json
from pathlib import Path

import httpx
import pytest
import respx
from conftest import GW, LEAD_ID, PROP_A, TENANT_ID, make_payload, make_settings, prop
from pydantic import ValidationError

from agent.bridge import BridgeLLM, BridgeModelError, parse_response
from agent.engine import FALLBACK_DOWN, run_agent
from app.config import Settings
from tools.gateway import GatewayClient


def ok(data):
    return httpx.Response(200, json={"success": True, "data": data})


async def answer_next(root: Path, reply_for, max_wait: float = 5.0) -> list[dict]:
    """Hace de "modelo": responde cada petición nueva hasta que no lleguen más."""
    seen: list[dict] = []
    idle = 0.0
    while idle < max_wait:
        pending = [
            p
            for p in sorted((root / "requests").glob("*.json"))
            if not (root / "responses" / p.name).exists()
        ]
        if not pending:
            await asyncio.sleep(0.05)
            idle += 0.05
            continue
        idle = 0.0
        for p in pending:
            req = json.loads(p.read_text("utf-8"))
            seen.append(req)
            (root / "responses" / p.name).write_text(json.dumps(reply_for(req, len(seen))), "utf-8")
    return seen


def test_bridge_prohibido_en_produccion_y_sin_env(tmp_path):
    base = {"ai_internal_token": "t" * 20, "ai_provider": "bridge", "ai_bridge_dir": str(tmp_path)}
    for env in ("production", "prod", "staging"):
        with pytest.raises(ValidationError, match="nunca en producción"):
            Settings(_env_file=None, env=env, **base)
    # Sin ENV (como el compose de producción) tampoco arranca.
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **base)
    with pytest.raises(ValidationError, match="AI_BRIDGE_DIR"):
        Settings(
            _env_file=None, env="development", ai_internal_token="t" * 20, ai_provider="bridge"
        )
    s = Settings(_env_file=None, env="development", **base)
    assert s.bridge_enabled and s.ai_configured and not s.google_api_key


def test_parse_response_formatos():
    r = parse_response(
        {"parts": [{"text": "hola"}, {"function_call": {"name": "buscar_propiedades", "args": {}}}]}
    )
    parts = r.candidates[0].content.parts
    assert parts[0].text == "hola" and parts[1].function_call.name == "buscar_propiedades"
    short = parse_response({"text": "solo texto"})
    assert short.candidates[0].content.parts[0].text == "solo texto"
    with pytest.raises(BridgeModelError):
        parse_response({"error": {"code": 503, "message": "caído"}})


@respx.mock
async def test_turno_completo_por_el_puente(tmp_path):
    respx.post(f"{GW}/search-properties").mock(
        return_value=ok({"properties": [prop(PROP_A, "Apto Laureles", "REF9")], "total": 1})
    )
    respx.post(f"{GW}/update-lead").mock(return_value=ok({"lead_id": LEAD_ID}))
    respx.post(f"{GW}/log-property-views").mock(return_value=ok({"count": 1}))

    def reply_for(req, n):
        if n == 1:
            return {
                "parts": [
                    {"function_call": {"name": "buscar_propiedades", "args": {"zone": "Laureles"}}}
                ]
            }
        return {
            "parts": [{"text": "Mira esta:\n🏠 *Apto Laureles*\n💰 $450.000.000 COP\nRef: REF9"}]
        }

    llm = BridgeLLM(str(tmp_path), timeout_seconds=10)
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID, turn_token="bt1.a.b")  # noqa: S106
    payload = make_payload(inbound={"text": "busco en Laureles", "sender_name": "Juan"})
    agent = asyncio.create_task(run_agent(payload, settings=make_settings(), llm=llm, gateway=gw))
    seen = await answer_next(tmp_path, reply_for, max_wait=1.0)
    out = await agent
    await gw.aclose()

    assert out.reply_text.startswith("Mira esta") and out.context_update.shown_property_ids == [
        PROP_A
    ]
    first, second = seen[0], seen[1]
    assert first["format"] == "inmobiliaria-bridge/1" and first["purpose"] == "agent"
    assert "CONFIDENCIALIDAD Y SEGURIDAD" in first["system_instruction"]
    names = {t["name"] for t in first["tools"]}
    assert {"buscar_propiedades", "consultar_historial", "solicitar_cita"} <= names
    hist = next(t for t in first["tools"] if t["name"] == "consultar_historial")
    assert "texto" in hist["parameters"]["properties"]
    assert first["contents"][-1] == {"role": "user", "parts": [{"text": "busco en Laureles"}]}
    # La segunda petición lleva la llamada del modelo y el resultado de la herramienta.
    fr = second["contents"][-1]["parts"][0]["function_response"]
    assert fr["name"] == "buscar_propiedades"
    assert fr["response"]["data"]["properties"][0]["title"] == "Apto Laureles"
    # La credencial del turno nunca aparece en lo que ve el "modelo".
    assert "bt1.a.b" not in json.dumps(seen)


async def test_timeout_del_puente_da_mensaje_de_contingencia(tmp_path):
    llm = BridgeLLM(str(tmp_path), timeout_seconds=0.3)
    gw = GatewayClient("http://api.test", "svc-key", TENANT_ID)
    out = await run_agent(make_payload(), settings=make_settings(), llm=llm, gateway=gw)
    await gw.aclose()
    assert out.fallback is True and out.reply_text == FALLBACK_DOWN
    assert list((tmp_path / "requests").glob("*.json"))  # la petición quedó escrita
