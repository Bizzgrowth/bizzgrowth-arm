"""Mide el tamaño de lo que se le envía al modelo en un turno (velocidad y caché).

Uso (desde `apps/ai`):  uv run python scripts/medir_prompt.py [--historial N]

Imprime, para un SALUDO de primer contacto con la configuración por defecto:
- caracteres del prompt de sistema y de las declaraciones de herramientas (JSON de OpenAI/DeepSeek);
- tokens ESTIMADOS (no hay tokenizador local de DeepSeek ni de Gemini: se aproxima con 1 token ≈
  4 caracteres, el valor que publican ambos proveedores para texto mixto; en español real suele
  salir un poco más, por eso también se imprime la cota con 3,5);
- el PREFIJO ESTÁTICO común a dos clientes distintos (lo que puede reutilizar la caché de
  prefijos de DeepSeek/Gemini) y la cola variable.
Con `--historial N` agrega N mensajes de historial simulado y mide su costo con el presupuesto de
tokens de la ventana (`history_token_budget`) por defecto y con los valores propuestos.
Nada se guarda: la salida va a la consola.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("AI_INTERNAL_TOKEN", "medicion-local-0123456789")

from google.genai import types  # noqa: E402

from agent.assistant import resolve_payload  # noqa: E402
from agent.engine.context import select_window  # noqa: E402
from agent.prompts import build_system_instruction  # noqa: E402
from agent.providers.openai_compat import tools_of  # noqa: E402
from app.schemas import AgentRunIn, MessageIn  # noqa: E402
from tools.declarations import build_tool  # noqa: E402


def _payload(name: str, now: str, first: bool) -> AgentRunIn:
    return AgentRunIn.model_validate(
        {
            "tenant": {
                "id": "11111111-1111-4111-8111-111111111111",
                "name": "Inmobiliaria Horizonte",
                "slug": "horizonte",
                "bot_prompt": "Eres Sofía, asesora de Inmobiliaria Horizonte.",
                "public_catalog_url": "https://app.test/p/horizonte/propiedades",
                "currency": "COP",
                "timezone": "America/Bogota",
            },
            "lead": {"id": "22222222-2222-4222-8222-222222222222", "name": name},
            "conversation": {
                "id": "33333333-3333-4333-8333-333333333333",
                "bot_paused": False,
                "messages": [],
                "first_contact": first,
            },
            "context": {"shown_property_ids": [], "media_sent": []},
            "appointments": [],
            "inbound": {"text": "Hola", "media_descriptions": [], "sender_name": name},
            "now": now,
        }
    )


def _system(payload: AgentRunIn) -> str:
    assistant = resolve_payload(payload)
    return build_system_instruction(
        assistant=assistant,
        contact_name=payload.lead.name if payload.lead else "Cliente",
        appointments=[],
        bot_prompt=None,
        rag_context=None,
        now=payload.now,
        conversation_summary="",
        first_contact=bool(payload.conversation.first_contact),
    )


def _tools_json(payload: AgentRunIn) -> str:
    assistant = resolve_payload(payload)
    cfg = types.GenerateContentConfig(tools=[build_tool(allowed=assistant.tools)])
    return json.dumps(tools_of(cfg), ensure_ascii=False)


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b, strict=False):
        if x != y:
            break
        n += 1
    return n


def _tok(chars: int) -> str:
    return f"{chars:>6} car ≈ {round(chars / 4):>5} tok (cota {round(chars / 3.5):>5})"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--historial", type=int, default=0)
    args = parser.parse_args()

    p1 = _payload("Juan", "2026-11-06T10:00:00-05:00", True)
    p2 = _payload("María Fernanda", "2026-11-07T21:35:00-05:00", True)
    p3 = _payload("Carlos", "2026-11-08T15:10:00-05:00", False)
    s1, s2, s3 = _system(p1), _system(p2), _system(p3)
    tools = _tools_json(p1)
    prefix = _common_prefix(s1, s2)
    returning = _common_prefix(s1, s3)
    print("Saludo de primer contacto (configuración por defecto)")
    print(f"  prompt de sistema:       {_tok(len(s1))}")
    print(f"  declaraciones (tools):   {_tok(len(tools))}")
    print(f"  total por llamada:       {_tok(len(s1) + len(tools))}")
    print(f"  prefijo común 2 clientes:{_tok(prefix)} ({prefix * 100 // max(1, len(s1))} %)")
    print(f"  cola variable:           {_tok(len(s1) - prefix)}")
    print(f"  prefijo nuevo↔recurrente:{_tok(returning)} ({returning * 100 // max(1, len(s1))} %)")

    if args.historial:
        user = "Busco apartamento en Laureles de 3 habitaciones, hasta 450 millones, con balcón."
        bot = (
            "Mira esta opción 🏡\n🏠 *Apartamento en Laureles*\n💰 $430.000.000 COP\n"
            "📍 Laureles, Medellín · ubicación aproximada\n🛏️ 3 hab | 🛁 2 baños | 📐 92 m²\n"
            "💳 Admón: $380.000\nRef: HOR-104\n🔗 https://app.test/p/horizonte/propiedades/abc\n"
            "Tiene balcón, parqueadero cubierto y queda a dos cuadras de la 70. "
            "¿Te gustaría verlo este sábado? Tengo cupos en la mañana."
        )
        turns = [
            MessageIn(
                role="user" if i % 2 == 0 else "assistant", content=user if i % 2 == 0 else bot
            )
            for i in range(args.historial)
        ]
        for budget, max_msgs in ((4000, 40), (8000, 60), (12000, 60), (24000, 80)):
            window, dropped = select_window(turns, "Hola", max_msgs, token_budget=budget)
            chars = sum(len(text) for _, text in window)
            print(
                f"  historial {args.historial} msj · presupuesto {budget:>5}/{max_msgs}: "
                f"{len(window):>3} en ventana, {dropped:>3} al resumen, {_tok(chars)}"
            )


if __name__ == "__main__":
    main()
