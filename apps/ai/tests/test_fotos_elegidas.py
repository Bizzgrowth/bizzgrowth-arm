"""El asistente envía SOLO las fotos/videos que eligió quien publica, de UNA propiedad de
interés, en tramos con «¿te mando más?» y sin repetir; sin selección, solo la portada y el enlace.

La API impone todo esto (lo que se ve aquí es lo que la IA pide e informa al modelo): la pasarela
solo le devuelve lo elegido y el envío vuelve a leer la selección de la base."""

from conftest import LEAD_ID, PROP_A, PROP_B, TENANT_ID, prop

from tools.declarations import DECLARATIONS
from tools.runtime import ToolRuntime
from tools.state import RunState, sent_media_count


def runtime(gateway, *, media_sent=(), per_property=5, per_turn=5) -> ToolRuntime:
    state = RunState(tenant_id=TENANT_ID, lead_id=LEAD_ID, media_sent=set(media_sent))
    return ToolRuntime(gateway, state, media_per_property=per_property, media_per_turn=per_turn)


def elegidas(pid: str, n: int, videos: int = 0) -> dict:
    """Lo que devuelve la pasarela de una propiedad con `n` fotos elegidas (y videos)."""
    return {
        **prop(pid, "Apto 302", images=n),
        "videos": [f"https://cdn.test/{pid}/v{i}.mp4" for i in range(videos)],
        "media_selected": True,
        "media_total": n + videos,
    }


def keys(pid: str, n: int, kind: str = "i") -> list[str]:
    return [f"{pid}:{kind}:{i:012x}" for i in range(n)]


async def test_primer_tramo_avisa_que_el_pie_ofrece_mas(gateway):
    rt = runtime(gateway)
    rt.state.properties_seen[PROP_A] = elegidas(PROP_A, 10)
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is True
    assert "Salen 5 de 10" in res["note"] and "no lo repitas" in res["note"]
    assert [(m.property_id, len(m.urls)) for m in rt.state.media_queue] == [(PROP_A, 5)]


async def test_mas_fotos_cuenta_lo_ya_enviado_y_el_ultimo_tramo(gateway):
    rt = runtime(gateway, media_sent=keys(PROP_A, 5))
    rt.state.properties_seen[PROP_A] = elegidas(PROP_A, 10)
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is True and "las 5 que quedan de 10" in res["note"]


async def test_todo_enviado_comparte_el_enlace(gateway):
    rt = runtime(gateway, media_sent=keys(PROP_A, 3))
    rt.state.properties_seen[PROP_A] = elegidas(PROP_A, 3)
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is False and "enlace de la ficha" in res["error"]
    assert rt.state.media_queue == []


async def test_sin_seleccion_solo_la_portada_con_enlace(gateway):
    rt = runtime(gateway)
    portada = {**prop(PROP_A, "Casa", images=1), "videos": [], "media_selected": False}
    rt.state.properties_seen[PROP_A] = portada
    res = await rt.execute("enviar_media", {"property_id": PROP_A})
    assert res["success"] is True and "SOLO la portada" in res["note"]
    # Ya enviada la portada, no hay más: el enlace.
    rt2 = runtime(gateway, media_sent=keys(PROP_A, 1))
    rt2.state.properties_seen[PROP_A] = portada
    again = await rt2.execute("enviar_media", {"property_id": PROP_A})
    assert again["success"] is False and "enlace" in again["error"]


async def test_video_solo_si_lo_eligieron(gateway):
    rt = runtime(gateway)
    rt.state.properties_seen[PROP_A] = elegidas(PROP_A, 2, videos=0)
    res = await rt.execute("enviar_media", {"property_id": PROP_A, "media_type": "video"})
    assert res["success"] is False and "No hay videos" in res["error"]
    rt.state.properties_seen[PROP_B] = elegidas(PROP_B, 2, videos=1)
    ok = await rt.execute("enviar_media", {"property_id": PROP_B, "media_type": "video"})
    assert ok["success"] is True
    assert [(m.type, len(m.urls)) for m in rt.state.media_queue] == [("video", 1)]


def test_ficha_automatica_solo_la_primera_vez(gateway):
    rt = runtime(gateway)
    rt.state.properties_seen[PROP_A] = elegidas(PROP_A, 4)
    assert rt.auto_queue_album(PROP_A)
    ya = runtime(gateway, media_sent=keys(PROP_A, 1))
    ya.state.properties_seen[PROP_A] = elegidas(PROP_A, 4)
    assert not ya.auto_queue_album(PROP_A)


def test_conteo_por_archivo_ignora_claves_viejas():
    sent = {PROP_A, f"{PROP_A}:video", *keys(PROP_A, 2), *keys(PROP_A, 1, "v"), *keys(PROP_B, 4)}
    assert sent_media_count(sent, PROP_A) == 3
    assert sent_media_count(sent, PROP_A, video_only=True) == 1


def test_la_herramienta_dice_que_son_las_elegidas_y_nunca_en_listado():
    decl = next(d for d in DECLARATIONS if d["name"] == "enviar_media")
    assert "eligió" in decl["description"] and "Nunca en un listado" in decl["description"]
