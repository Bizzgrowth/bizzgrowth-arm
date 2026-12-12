"""Mide los tokens de entrada de un turno con varias búsquedas.

Uso (desde `apps/ai`):  uv run python scripts/medir_conversacion.py

Reproduce el turno «arrendar» de una conversación de ejemplo: el inventario solo
tiene venta en Chía y el modelo llama `buscar_propiedades` tres veces seguidas (arriendo en
Bogotá, arriendo sin zona y otra vez arriendo) antes de responder. Corre el MOTOR REAL con un
modelo de guion y una pasarela en memoria, y suma por llamada al modelo: prompt de sistema +
declaraciones + historial/resultados (tokens ESTIMADOS: 1 token ≈ 4 caracteres; no hay
tokenizador local). No llama a ningún proveedor ni guarda nada.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("AI_INTERNAL_TOKEN", "medicion-local-0123456789")

import httpx  # noqa: E402
from google.genai import types  # noqa: E402

from agent.engine import run_agent  # noqa: E402
from agent.providers.openai_compat import tools_of  # noqa: E402
from app.config import Settings  # noqa: E402
from app.schemas import AgentRunIn  # noqa: E402
from tools.gateway import GatewayClient  # noqa: E402

TENANT = "11111111-1111-4111-8111-111111111111"
INVENTARIO = [
    {
        "id": f"aaaaaaaa-aaaa-4aaa-8aaa-00000000000{i}",
        "title": f"Edificio Mirador del Parque — apartamento {i}",
        "property_type": "apartment",
        "operation_type": "sale",
        "price": 431_290_000 + i * 10_000_000,
        "currency": "COP",
        "city": "Chía",
        "zone": "Centro",
        "bedrooms": 3,
        "bathrooms": 2,
        "total_area": 70 + i,
        "images": [f"https://cdn.test/{i}/{n}.jpg" for n in range(10)],
        "videos": [],
        "property_code": f"MP-{i}",
        "is_featured": i == 1,
    }
    for i in range(1, 7)
]


def _gateway(request: httpx.Request) -> httpx.Response:
    slug = request.url.path.rsplit("/", 1)[-1]
    body = json.loads(request.content or b"{}")
    if slug == "search-properties":
        f = body.get("filters") or {}
        props = [
            p
            for p in INVENTARIO
            if (not f.get("operation_type") or p["operation_type"] == f["operation_type"])
            and (not f.get("city") or f["city"].lower() in p["city"].lower())
        ][: int(body.get("limit", 6))]
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "properties": props,
                    "total": len(props),
                    "has_more": False,
                    "catalog_url": "https://app.test/p/horizonte",
                },
            },
        )
    return httpx.Response(200, json={"success": True, "data": {}})


class Guion:
    """Modelo simulado que registra el tamaño de cada petición."""

    def __init__(self, pasos: list[Any]) -> None:
        self.pasos = list(pasos)
        self.peticiones: list[int] = []

    async def generate(self, *, model: str, contents: list, config: Any) -> Any:
        sistema = config.system_instruction or ""
        herramientas = json.dumps(tools_of(config), ensure_ascii=False) if config.tools else ""
        historial = sum(len(c.model_dump_json(exclude_none=True)) for c in contents)
        self.peticiones.append(len(sistema) + len(herramientas) + historial)
        paso = self.pasos.pop(0) if self.pasos else "¿Te cuento de las opciones en venta?"
        if isinstance(paso, tuple):
            part = types.Part(function_call=types.FunctionCall(name=paso[0], args=paso[1]))
        else:
            part = types.Part(text=paso)
        return types.GenerateContentResponse(
            candidates=[types.Candidate(content=types.Content(role="model", parts=[part]))]
        )


async def _turno(pasos: list[Any]) -> tuple[list[int], Any, int]:
    payload = AgentRunIn.model_validate(
        {
            "tenant": {
                "id": TENANT,
                "name": "Inmobiliaria Horizonte",
                "timezone": "America/Bogota",
            },
            "lead": {"id": "22222222-2222-4222-8222-222222222222", "name": "Cliente"},
            "conversation": {"id": "33333333-3333-4333-8333-333333333333", "messages": []},
            "context": {"shown_property_ids": [], "media_sent": []},
            "appointments": [],
            "inbound": {"text": "arrendar", "media_descriptions": []},
            "now": "2026-11-28T17:52:00-05:00",
        }
    )
    llm = Guion(pasos)
    hits: list[str] = []

    def contar(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/search-properties"):
            hits.append("s")
        return _gateway(request)

    settings = Settings(_env_file=None, ai_internal_token=os.environ["AI_INTERNAL_TOKEN"])
    turno = "turno-de-medicion"
    gw = GatewayClient(
        "http://api.test", "k", TENANT, transport=httpx.MockTransport(contar), turn_token=turno
    )
    try:
        out = await run_agent(payload, settings=settings, llm=llm, gateway=gw)
    finally:
        await gw.aclose()
    return llm.peticiones, out, len(hits)


def _imprimir(titulo: str, peticiones: list[int], out: Any, pasarela: int) -> None:
    total = sum(peticiones)
    print(titulo)
    for i, chars in enumerate(peticiones, 1):
        print(f"  llamada {i}: {chars:>6} car ≈ {round(chars / 4):>5} tok")
    print(f"  total del turno: {total:>6} car ≈ {round(total / 4):>5} tok")
    print(f"  consultas de búsqueda a la pasarela: {pasarela}")
    print(f"  respuesta: {out.reply_text[:110]!r}")


RESPUESTA = (
    "En arriendo no tengo ahora, pero en venta tengo el Edificio Mirador del Parque en Chía. "
    "¿Te cuento?"
)


async def main() -> None:
    tres = [
        ("buscar_propiedades", {"operation_type": "rent", "city": "Bogotá"}),
        ("buscar_propiedades", {"operation_type": "rent"}),
        ("buscar_propiedades", {"operation_type": "rent", "city": "Chía"}),
        RESPUESTA,
    ]
    _imprimir("A) El modelo insiste: 3 búsquedas en el turno", *await _turno(tres))
    una = [("buscar_propiedades", {"operation_type": "rent", "city": "Bogotá"}), RESPUESTA]
    _imprimir("B) El modelo responde tras la primera búsqueda", *await _turno(una))


if __name__ == "__main__":
    asyncio.run(main())
