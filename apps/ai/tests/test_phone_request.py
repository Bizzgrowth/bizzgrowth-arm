"""El asistente pide el número SOLO si WhatsApp lo ocultó y hace falta, y una sola vez."""

import datetime

from conftest import ScriptedLLM, make_payload, make_settings, text_resp

from agent.assistant.phone_request import asked_for_phone
from agent.engine import run_agent
from agent.prompts import build_system_instruction

NOW = datetime.datetime(2026, 11, 28, 10, 0, tzinfo=datetime.timezone(datetime.timedelta(hours=-5)))
SECTION = "CANAL: WhatsApp con número oculto"


def _build(**kw):
    base = dict(
        contact_name="Juan",
        appointments=None,
        bot_prompt="",
        rag_context="",
        now=NOW,
        catalog_url="https://app.test/p/demo/propiedades",
    )
    base.update(kw)
    return build_system_instruction(**base)


def test_whatsapp_con_telefono_nunca_lo_pide():
    p = _build(channel="whatsapp", has_phone=True)
    assert SECTION not in p
    assert "actualizar_lead(telefono=...)" not in p


def test_whatsapp_sin_telefono_lo_pide_una_vez_y_solo_si_hace_falta():
    p = _build(channel="whatsapp", has_phone=False)
    assert SECTION in p
    assert "UNA sola vez" in p and "SOLO cuando haga falta" in p
    assert "SIEMPRE al agendar una visita" in p and "que lo llamen" in p
    assert "actualizar_lead(telefono=...)" in p
    assert "no insistas" in p
    assert "Ya le pediste el número" not in p


def test_whatsapp_sin_telefono_ya_pedido_no_insiste():
    p = _build(channel="whatsapp", has_phone=False, phone_asked=True)
    assert SECTION in p
    assert "NO se lo vuelvas a pedir" in p


def test_instagram_ya_pedido_no_insiste():
    p = _build(channel="instagram", has_phone=False, phone_asked=True)
    assert "ya se lo pediste" in p and "no lo vuelvas a pedir" in p


def test_detecta_si_ya_lo_pidio():
    assert asked_for_phone(
        [{"role": "assistant", "content": "¡Listo! ¿Me compartes tu número de celular?"}]
    )
    assert asked_for_phone(
        [{"role": "assistant", "content": "¿Cuál es tu teléfono para que el asesor te llame?"}]
    )
    # Lo dijo el cliente, o el asistente habló de números sin pedirlo: no cuenta.
    assert not asked_for_phone([{"role": "user", "content": "¿quieres mi número?"}])
    assert not asked_for_phone(
        [{"role": "assistant", "content": "El apartamento queda en el número 45 de la calle 10."}]
    )
    assert not asked_for_phone([])


async def _system_for(payload):
    llm = ScriptedLLM(text_resp("Hola, ¿en qué te ayudo?"))
    await run_agent(payload, settings=make_settings(), llm=llm, gateway=_NoGateway())
    return llm.calls[0]["config"].system_instruction


class _NoGateway:
    """El turno solo responde texto: no llama a la API."""

    async def call(self, *_a, **_k):  # pragma: no cover - no debe llamarse
        raise AssertionError("no se esperaba llamar al gateway")

    async def aclose(self):
        return None


async def test_turno_whatsapp_sin_numero_incluye_la_regla():
    payload = make_payload(
        lead={"id": "22222222-2222-4222-8222-222222222222", "name": "Ana", "phone": None},
        inbound={"text": "Hola", "media_descriptions": [], "sender_name": "Ana", "phone": None},
        channel={"type": "whatsapp", "has_phone": False},
    )
    assert SECTION in await _system_for(payload)


async def test_turno_whatsapp_con_numero_no_incluye_la_regla():
    assert SECTION not in await _system_for(make_payload())


async def test_turno_sin_numero_que_ya_lo_pidio_no_insiste():
    payload = make_payload(
        lead={"id": "22222222-2222-4222-8222-222222222222", "name": "Ana", "phone": None},
        inbound={"text": "mañana a las 3", "media_descriptions": [], "phone": None},
        channel={"type": "whatsapp", "has_phone": False},
        conversation={
            "id": "33333333-3333-4333-8333-333333333333",
            "bot_paused": False,
            "messages": [
                {"role": "user", "content": "quiero visitar el apto"},
                {"role": "assistant", "content": "¡Claro! ¿Me compartes tu número de celular?"},
                {"role": "user", "content": "prefiero no"},
            ],
        },
    )
    assert "NO se lo vuelvas a pedir" in await _system_for(payload)


def _scheduling(p: str) -> str:
    start = p.index("**AGENDAMIENTO DE VISITAS**")
    return p[start : p.index("\n**", start + 5) if "\n**" in p[start + 5 :] else len(p)]


def test_sin_numero_el_celular_es_un_dato_mas_para_agendar():
    """Pedido del usuario 2026-11-30: sin número, al agendar pide nombre, cédula y celular."""
    p = _scheduling(_build(channel="whatsapp", has_phone=False))
    assert "pide nombre completo, número de cédula y un número de celular de contacto" in p
    assert "ANTES de solicitar_cita" in p and "agenda igual sin insistir" in p
    assert "SIEMPRE al agendar una visita" in _build(channel="whatsapp", has_phone=False)


def test_con_numero_solo_nombre_y_cedula():
    p = _scheduling(_build(channel="whatsapp", has_phone=True))
    assert "pide nombre completo y número de cédula" in p
    assert "celular de contacto" not in p


def test_ya_pedido_agenda_sin_el():
    p = _scheduling(_build(channel="whatsapp", has_phone=False, phone_asked=True))
    assert "celular de contacto" not in p
    assert "agenda sin él y no lo vuelvas a pedir" in p


def test_el_numero_de_habitaciones_no_es_pedir_el_celular():
    # Caso real (Andrés): la IA mencionó «el número de habitaciones» en un mensaje con pregunta y
    # se dio por pedido el celular; nunca lo pidió.
    assert not asked_for_phone(
        [
            {
                "role": "assistant",
                "content": "En las fichas no me aparece el número de habitaciones. "
                "¿Quieres que te muestre la 404?",
            }
        ]
    )
    assert not asked_for_phone(
        [{"role": "assistant", "content": "¿Me das tu nombre completo y el número de cédula?"}]
    )
    assert not asked_for_phone(
        [
            {
                "role": "assistant",
                "content": "¿Cuántas personas van? Necesito el número de asistentes.",
            }
        ]
    )


def test_si_lo_pidio_en_una_pregunta_se_detecta():
    assert asked_for_phone(
        [{"role": "assistant", "content": "Listo. ¿Me compartes un número de celular de contacto?"}]
    )
    assert asked_for_phone(
        [{"role": "assistant", "content": "Perfecto ✅ ¿Cuál es tu número para el asesor?"}]
    )
