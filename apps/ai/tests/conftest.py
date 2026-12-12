import datetime as dt
import os
from collections.abc import AsyncIterator
from typing import Any

import pytest

os.environ.setdefault("AI_INTERNAL_TOKEN", "token-de-prueba-0123456789")

from google.genai import types  # noqa: E402

from app.config import Settings  # noqa: E402
from app.schemas import AgentRunIn  # noqa: E402
from tools.gateway import GatewayClient  # noqa: E402

TOKEN = "token-de-prueba-0123456789"  # noqa: S105
TENANT_ID = "11111111-1111-4111-8111-111111111111"
LEAD_ID = "22222222-2222-4222-8222-222222222222"
CONV_ID = "33333333-3333-4333-8333-333333333333"
PROP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
PROP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
BASE = "http://api.test"
GW = f"{BASE}/internal/bot"
PHONE = "+573001112233"


def make_settings(**kw: Any) -> Settings:
    base: dict[str, Any] = {
        "ai_internal_token": TOKEN,
        "api_internal_url": BASE,
        "api_service_key": "svc-key",
        "google_api_key": "g-key",
    }
    base.update(kw)
    return Settings(_env_file=None, **base)


def make_payload(**kw: Any) -> AgentRunIn:
    data: dict[str, Any] = {
        "tenant": {
            "id": TENANT_ID,
            "name": "Inmobiliaria Demo",
            "slug": "demo",
            "bot_prompt": "Eres Urba, amable.",
            "public_catalog_url": "https://app.test/p/demo/propiedades",
            "currency": "COP",
            "timezone": "America/Bogota",
        },
        "lead": {"id": LEAD_ID, "name": "Juan", "phone": PHONE},
        "conversation": {"id": CONV_ID, "bot_paused": False, "messages": []},
        "context": {"shown_property_ids": [], "media_sent": []},
        "appointments": [],
        "rag_context": None,
        "inbound": {"text": "Hola", "media_descriptions": [], "sender_name": "Juan"},
        "now": "2026-11-06T10:00:00-05:00",
    }
    data.update(kw)
    return AgentRunIn.model_validate(data)


def prop(pid: str, title: str, code: str = "REF1", images: int = 3, **extra: Any) -> dict:
    return {
        "id": pid,
        "title": title,
        "price": 450_000_000,
        "currency": "COP",
        "address": "Calle 1",
        "zone": "Chapinero",
        "city": "Bogotá",
        "property_code": code,
        "images": [f"https://cdn.test/{pid}/{i}.jpg" for i in range(images)],
        "videos": [f"https://cdn.test/{pid}/v.mp4"],
        **extra,
    }


# --- LLM simulado -------------------------------------------------------------------


def call_resp(
    *calls: tuple[str, dict], tokens: tuple[int, int] = (10, 5)
) -> types.GenerateContentResponse:
    parts = [types.Part(function_call=types.FunctionCall(name=n, args=a)) for n, a in calls]
    return types.GenerateContentResponse(
        candidates=[types.Candidate(content=types.Content(role="model", parts=parts))],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=tokens[0], candidates_token_count=tokens[1]
        ),
    )


def text_resp(text: str, tokens: tuple[int, int] = (10, 5)) -> types.GenerateContentResponse:
    return types.GenerateContentResponse(
        candidates=[
            types.Candidate(content=types.Content(role="model", parts=[types.Part(text=text)]))
        ],
        usage_metadata=types.GenerateContentResponseUsageMetadata(
            prompt_token_count=tokens[0], candidates_token_count=tokens[1]
        ),
    )


class ScriptedLLM:
    """LLM que devuelve respuestas en orden y registra cada llamada."""

    def __init__(self, *responses: Any) -> None:
        self.responses = list(responses)
        self.calls: list[dict[str, Any]] = []

    async def generate(self, *, model: str, contents: list, config: Any) -> Any:
        self.calls.append({"model": model, "contents": list(contents), "config": config})
        if not self.responses:
            raise AssertionError("ScriptedLLM sin más respuestas")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


@pytest.fixture
async def gateway() -> AsyncIterator[GatewayClient]:
    async def no_sleep(_: float) -> None:
        return None

    gw = GatewayClient(BASE, "svc-key", TENANT_ID, retries=3, sleep=no_sleep)
    yield gw
    await gw.aclose()


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.UTC)
