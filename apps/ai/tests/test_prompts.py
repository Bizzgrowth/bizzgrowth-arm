"""Prompt del sistema: reglas 'no inventar', clasificador, truncado, zona horaria y catálogo."""

import datetime as dt

from agent.prompts import build_system_instruction, format_now

NOW = dt.datetime(2026, 11, 6, 15, 0, tzinfo=dt.UTC)


def _build(**kw):
    base = dict(
        contact_name="Juan",
        appointments=None,
        bot_prompt="",
        rag_context="",
        now=NOW,
        catalog_url="https://app.test/p/amarilo/propiedades",
    )
    base.update(kw)
    return build_system_instruction(**base)


def test_prompt_formatea_sin_placeholders_sueltos():
    p = _build()
    for ph in ("{catalog", "{bot_prompt_section}", "{contact_name}", "{tz_name}", "{example_iso}"):
        assert ph not in p
    assert "https://app.test/p/amarilo/propiedades/[id]" in p


def test_prompt_sin_catalogo_no_inventa_enlaces():
    p = _build(catalog_url=None)
    assert "No hay catálogo público configurado" in p
    assert "/[id]" not in p


def test_prompt_incluye_clasificador_vender_comprar():
    p = _build()
    assert "CONSIGNAR" in p
    assert "crear_escalacion" in p


def test_prompt_incluye_regla_no_inventar_y_no_negociar():
    p = _build()
    assert "NO INVENTAR" in p
    assert "no_exact_match" in p
    assert "Nunca negocies precios" in p


def test_prompt_limita_tres_propiedades():
    # fichas 🏠 hasta 3; el listado numerado va en un solo mensaje (hasta 10).
    p = _build()
    assert "Fichas completas (🏠) por respuesta: máximo 3" in p
    assert "UN solo mensaje, máximo 10" in p and "Dime el número" in p


def test_prompt_maneja_copy_de_pauta():
    p = _build()
    assert "PAUTA" in p and "hashtags" in p.lower()


def test_bot_prompt_largo_se_trunca_al_limite():
    p = _build(bot_prompt="X" * 5000, bot_prompt_max=3000)
    assert "X" * 3001 not in p
    assert "X" * 3000 in p
    assert "[…]" in p


def test_rag_context_largo_se_trunca():
    largo = "DATO " * 1000
    p = _build(rag_context=largo, rag_max=2000)
    assert largo not in p and "[…]" in p


def test_bot_prompt_corto_no_se_trunca():
    p = _build(bot_prompt="Atiende con cariño y menciona la promo de marzo.")
    assert "promo de marzo. […]" not in p
    assert "promo de marzo" in p


def test_llaves_en_bot_prompt_no_rompen_format():
    assert "{peligro}" in _build(bot_prompt="usa {peligro} literal")


def test_hora_en_zona_del_tenant():
    legible, tz, off, example = format_now(NOW, "America/Bogota")
    assert tz == "America/Bogota" and off == "-05:00"
    assert "10:00" in legible and "viernes 6 de noviembre de 2026" in legible
    assert example.endswith("-05:00")


def test_zona_invalida_cae_en_utc():
    _, tz, off, _ = format_now(NOW, "Mars/Olympus")
    assert tz == "UTC" and off == "+00:00"


def test_citas_pendientes_se_listan():
    p = _build(
        appointments=[
            {
                "scheduled_at": "2026-11-07T10:00:00-05:00",
                "property_title": "Casa X",
                "status": "confirmed",
            }
        ]
    )
    assert "- 2026-11-07T10:00:00-05:00 — Casa X (estado: confirmed)" in p
    assert "- Citas pendientes: Ninguna cita pendiente." in _build()
    assert "- Citas pendientes: Ninguna cita pendiente." not in p
    assert "YA NO ESTÁ DISPONIBLE" not in p


def test_cita_de_propiedad_no_disponible_no_se_confirma():
    p = _build(
        appointments=[
            {
                "scheduled_at": "2026-11-07T10:00:00-05:00",
                "property_title": "Casa X",
                "status": "scheduled",
                "property_available": False,
            }
        ]
    )
    assert "Casa X (estado: scheduled) — LA PROPIEDAD YA NO ESTÁ DISPONIBLE" in p
    assert "un asesor lo contactará" in p


def test_prompt_whatsapp_no_cambia_sin_canal():
    p = _build()
    assert "atiende clientes por WhatsApp" in p
    assert "CANAL:" not in p


def test_prompt_instagram_sin_telefono_pide_el_numero_solo_si_hace_falta():
    p = _build(channel="instagram", has_phone=False)
    assert "atiende clientes por Instagram" in p
    assert "CANAL: Instagram" in p and "24 h" in p
    assert "actualizar_lead(telefono=...)" in p
    assert "{channel" not in p


def test_prompt_messenger_con_telefono_no_lo_pide():
    p = _build(channel="messenger", has_phone=True)
    assert "CANAL: Messenger" in p
    assert "actualizar_lead(telefono=...)" not in p


def test_prompt_ubicacion_aproximada_solo_zona_y_ciudad():
    """Con ubicación aproximada, nunca la dirección exacta hasta la visita confirmada."""
    p = _build()
    assert 'location_precision: "approximate"' in p
    assert "solo das barrio/zona y ciudad" in p
    assert "cuando el asesor confirme tu visita" in p
    assert "Dirección disponible al agendar visita" not in p


def test_sin_nombre_dado_por_el_cliente_no_saluda_por_nombre():
    """Pedido del usuario: nunca el nombre del perfil de WhatsApp (puede ser obsceno); el nombre
    completo se pide al agendar."""
    p = _build(contact_name=None)
    assert "aún no sabes su nombre" in p and "perfil de WhatsApp" in p
    assert "Cliente: Cliente" not in p
    con_nombre = _build(contact_name="Laura")
    assert "Cliente: Laura (te lo dijo el cliente)" in con_nombre
