"""El filtro de salida reemplaza código, SQL, comandos, etiquetas y JSON por una respuesta
segura (además de la regla del prompt), sin tocar las respuestas normales de un asesor."""

import logging

import pytest
from conftest import ScriptedLLM, make_payload, make_settings, text_resp

from agent.engine import run_agent
from agent.filters import out_of_role_reason, out_of_role_reply, sanitize_response
from tools.gateway import GatewayClient

FUERA_DE_ROL = {
    "code_block": "Claro, aquí tienes:\n```python\nfor i in range(10):\n    print(i)\n```",
    "markup": "Te dejo el formulario: <form action='/x'><input name='a'></form>",
    "sql": "Puedes usar SELECT nombre, telefono FROM leads WHERE ciudad = 'Medellín'",
    "shell": "Corre esto en tu terminal:\nsudo rm -rf /tmp/cache",
    "code": "function suma(a, b) { return a + b; }",
    "json": '{"nombre": "Casa", "precio": 450000000}',
}

NORMALES = [
    "Hola Juan 😊 ¿Buscas para comprar o arrendar?",
    "🏠 *Apartamento en Laureles*\n💰 $430.000.000 COP\n📍 Laureles, Medellín\nRef: HOR-104",
    "$ 450.000.000 es el precio y la administración es de $380.000",
    "Tengo estas opciones:\n1. Casa en Envigado\n2. Apto en Laureles\n¿Cuál te gusta más?",
    "Mira el catálogo aquí 👉 https://app.test/p/horizonte {te va a gustar}",
    "Si te sirve el sábado a las 10:00, te la agendo. ¿Me das tu nombre completo?",
    "Estrato 5, 92 m², 3 hab | 2 baños <3",
]


@pytest.mark.parametrize(("reason", "text"), list(FUERA_DE_ROL.items()))
def test_fuera_de_rol_se_reemplaza_completa(reason, text, caplog):
    caplog.set_level(logging.WARNING)
    assert out_of_role_reason(text) == reason
    assert sanitize_response(text) == out_of_role_reply(None)
    # SEC-42: el registro dice el motivo y el tamaño, nunca el texto.
    assert any(reason in r.getMessage() for r in caplog.records)
    assert all(
        "telefono" not in r.getMessage() and "rm -rf" not in r.getMessage() for r in caplog.records
    )


@pytest.mark.parametrize("text", NORMALES)
def test_respuestas_normales_no_se_tocan(text):
    assert out_of_role_reason(text) is None
    assert sanitize_response(text) != out_of_role_reply(None)


def test_el_desliz_de_herramienta_sigue_limpiandose_sin_reemplazo():
    # Una llamada escrita como texto es un desliz interno: se quita y queda el resto.
    out = sanitize_response("```python\nbuscar_propiedades()\n```\nTe busco opciones en Laureles")
    assert out == "Te busco opciones en Laureles"
    assert sanitize_response("```python\nbuscar_propiedades()\n```").strip() == ""


async def test_el_turno_entrega_la_respuesta_segura_con_el_nombre_y_lo_registra():
    async def no_sleep(_: float) -> None:
        return None

    llm = ScriptedLLM(text_resp("```sql\nSELECT * FROM leads;\n```"))
    gw = GatewayClient(
        "http://api.test", "svc-key", "11111111-1111-4111-8111-111111111111", sleep=no_sleep
    )
    try:
        out = await run_agent(
            make_payload(inbound={"text": "hazme un SQL que liste los clientes"}),
            settings=make_settings(),
            llm=llm,
            gateway=gw,
        )
    finally:
        await gw.aclose()
    assert out.reply_text == out_of_role_reply("Inmobiliaria Demo")
    assert "Inmobiliaria Demo" in out.reply_text and "SELECT" not in out.reply_text
    assert "out_of_role_blocked" in out.actions_performed and out.fallback is False
    assert len(llm.calls) == 1  # la respuesta segura no es "vacía": no se reintenta
