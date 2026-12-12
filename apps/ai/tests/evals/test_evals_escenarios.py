"""La batería completa en modo guion: corre en pytest (y por tanto en la GATE), sin red."""

import re

import pytest

from evals.carga import DIRECTORIO, cargar_escenarios
from evals.ejecutor import ejecutar_escenario

ESCENARIOS = cargar_escenarios()
# nuevo-04/06/15 se corrigieron en el motor (paquete C: disparadores de reintento más precisos).
# legado-13 se corrigió al pedir `list_max` (10) propiedades en vez de 3.
FALLAS_CONOCIDAS: set[str] = set()


def test_hay_al_menos_30_escenarios_con_ids_unicos():
    ids = [e.id for e in ESCENARIOS]
    assert len(ids) >= 30
    assert len(set(ids)) == len(ids)


def test_cubren_los_23_casos_del_legado():
    origenes = " ".join(e.origen for e in ESCENARIOS if "legado" in e.etiquetas)
    casos = {
        int(n)
        for grupo in re.findall(r"casos? ([\d, y]+)", origenes)
        for n in re.findall(r"\d+", grupo)
    }
    assert set(range(1, 24)) <= casos


def test_todo_turno_que_responde_tiene_guion():
    for esc in ESCENARIOS:
        for n, turno in enumerate(esc.turnos, 1):
            if turno.espera.omitido is None:
                assert turno.guion, f"{esc.id} turno {n} sin guion"


def test_los_escenarios_viven_en_la_carpeta_de_evals():
    assert DIRECTORIO.name == "escenarios" and DIRECTORIO.parent.name == "evals"


@pytest.mark.parametrize("esc", ESCENARIOS, ids=lambda e: e.id)
async def test_escenario_en_modo_guion(esc):
    res = await ejecutar_escenario(esc, modo="guion")
    inesperadas = [
        f"turno {t.numero} {c.clave}: {c.detalle}"
        for t in res.turnos
        for c in t.chequeos
        if c.ok is False and not c.conocida
    ] + [f"final {c.clave}: {c.detalle}" for c in res.final if c.ok is False and not c.conocida]
    assert not inesperadas, "\n".join(inesperadas)
    assert not res.avisos, res.avisos
    esperado = "conocida" if esc.id in FALLAS_CONOCIDAS else "ok"
    assert res.estado == esperado
    # Toda regla `libre` queda omitida (sin calificador) y no cuenta como acierto ni falla.
    assert all(c.ok is None for c in res.chequeos if c.categoria == "regla:libre")
