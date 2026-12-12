"""Lecciones de producción (2026-12-06) sobre imágenes en el copiloto.

1. «Crea una versión más moderna de esa misma» se tomó como create_image: inventó otra escena en
   otro formato en vez de mejorar SU foto. Es edit_image sobre esa imagen.
2. «Que no parezca un pasillo» salió en DOS formatos (dos vistas previas, doble costo): un pedido
   es una vista previa y solo se ponen los formatos que la persona nombró.
3. «Unos textos que encajen con esos colores para venderla» → «no tengo esa herramienta». Redactar
   es lo propio del copiloto y el modelo de imagen escribe textos exactos entre comillas.
4. el formato lo leía un regex en español en la API («historia», «cuadrada», «Instagram»): en
   inglés o portugués no funcionaba. Ahora lo decide la IA ("formats", "fit", "format_only") y la
   pregunta de Instagram la hace ella.
5. «¿la puedes enviar al grupo de automatizaciones y marketing?»: solo a destinos del equipo
   ya registrados (la IA recibe sus nombres), con propuesta y SÍ.
"""

from agent.copilot import COPILOT_SYSTEM, build_input
from agent.copilot_images import SUPPORTED_RATIOS
from app.copilot_schemas import CopilotRunIn
from images.prompts import CREATE_SYSTEM, EDIT_SYSTEM

# Sin saltos de línea: la prueba no depende de dónde se parte el texto del prompt.
PROMPT = " ".join(COPILOT_SYSTEM.split())


def test_una_version_de_esa_foto_es_editarla_no_crear() -> None:
    assert "versión más moderna DE ESA" in PROMPT
    assert "es edit_image sobre ESA imagen, no create_image" in PROMPT


def test_un_pedido_es_una_vista_previa_y_solo_formatos_nombrados() -> None:
    assert "UN pedido = UNA vista previa" in PROMPT
    assert "solo los formatos que la persona NOMBRÓ" in PROMPT


def test_redactar_textos_para_vender_es_suyo_y_los_pone_en_la_imagen() -> None:
    assert "TEXTOS PARA VENDER (redactar SÍ es lo tuyo" in PROMPT
    assert "Nunca digas que no puedes redactar ni poner textos" in PROMPT
    assert "con los textos EXACTOS entre comillas" in PROMPT


def test_editar_y_crear_escriben_el_texto_exacto_entre_comillas() -> None:
    for system in (EDIT_SYSTEM, CREATE_SYSTEM):
        flat = " ".join(system.split())
        assert "salvo que el pedido traiga textos exactos entre comillas" in flat
    assert "sin texto," not in EDIT_SYSTEM


def test_citar_una_vista_previa_es_esa_y_lo_descartado_no_va() -> None:
    """Producción 2026-12-06: citó la Vista previa 7 y preguntó «¿cuál?»; «no la 16:9» salió igual."""
    assert '"preview": N, sin preguntar cuál' in PROMPT
    assert "si descarta uno («mejor la 9:16, no la 16:9»), ese NO va" in PROMPT


def test_el_formato_lo_decide_la_ia_en_cualquier_idioma() -> None:
    """El servidor ya no lee palabras en español; la IA traduce el nombre a la relación."""
    assert "TÚ decides el formato; el sistema no adivina palabras" in PROMPT
    for ratio in SUPPORTED_RATIOS:
        assert ratio in PROMPT
    # Ejemplos en inglés y portugués además de español.
    assert '«make it a story» → ["9:16"]' in PROMPT
    assert '«deixa ela quadrada» → ["1:1"]' in PROMPT
    assert '«hazla para historia y feed» → ["9:16","4:5"]' in PROMPT


def test_instagram_sin_decir_cual_pregunta_la_ia() -> None:
    assert "«INSTAGRAM» SIN DECIR CUÁL" in PROMPT
    assert "NO llames edit_image ni create_image; intent answer y pregunta tú" in PROMPT
    assert "¿Para Instagram en 4:5 (vertical, el del feed) o 1:1 (cuadrada)?" in PROMPT
    assert "adivinar cuesta plata y tiempo" in PROMPT


def test_fit_y_format_only_con_su_porque() -> None:
    assert '"fit" al cambiar el formato: "crop"' in PROMPT
    assert "«crop it»" in PROMPT
    assert "«completa as bordas»" in PROMPT
    assert "recortar no gasta IA ni cupo; completar sí" in PROMPT
    assert '"format_only": true SOLO si lo ÚNICO que pidió es cambiar el formato' in PROMPT
    assert "«brighten it and make it square») → false" in PROMPT


def test_enviar_a_otro_destino_solo_de_la_lista() -> None:
    assert "send_image_to_team" in PROMPT
    assert "el nombre EXACTO de uno de «Destinos del equipo»" in PROMPT
    assert "NO propongas: intent answer preguntando cuál" in PROMPT
    assert "nunca números de teléfono" in PROMPT
    assert "«send it to the sales group»" in PROMPT


def test_la_ia_recibe_solo_nombres_de_destinos() -> None:
    base = {"tenant": {"id": "00000000-0000-4000-8000-000000000001"}}
    con = build_input(
        CopilotRunIn.model_validate(
            {**base, "team_destinations": ["Automatizaciones y marketing", "Gerencia"]}
        )
    )
    assert (
        "Destinos del equipo para enviar imágenes (solo estos, nombre exacto): "
        '"Automatizaciones y marketing", "Gerencia"'
    ) in con
    sin = build_input(CopilotRunIn.model_validate(base))
    assert "Destinos del equipo para enviar imágenes: (ninguno registrado)" in sin


def test_origen_de_la_imagen_lo_dice_la_ia_con_source() -> None:
    # «¿sobre la vista previa o la original?» se responde con "source", en cualquier idioma.
    assert '"source": "preview"' in PROMPT and '"source": "original"' in PROMPT
