"""Modos puente y gemini, informe JSON y línea de comandos de la batería."""

import asyncio
import json
import os
from pathlib import Path

import pytest

from agent.bridge import BridgeLLM
from agent.engine import GeminiLLM
from evals.calificador import Calificador
from evals.carga import Referencias, cargar_escenarios
from evals.cli import main
from evals.ejecutor import ejecutar_escenario
from evals.informe import informe_json, texto_consola


def pasos_puente(esc) -> list[dict]:
    """El guion del escenario en el formato de respuesta del puente (docs/api/ai-service.md §D)."""
    refs = Referencias(esc)
    out = []
    for turno in esc.turnos:
        for paso in turno.guion:
            if paso.texto is not None:
                out.append({"text": refs.sustituir(paso.texto)})
            else:
                calls = [{"name": c.nombre, "args": refs.sustituir(c.args)} for c in paso.llamar]
                out.append(
                    {"function_calls": calls, "usage": {"prompt_tokens": 7, "output_tokens": 3}}
                )
    return out


async def operador(raiz: Path, pasos: list[dict], fin: asyncio.Event, vistas: list[dict]) -> None:
    """Hace del "otro agente": responde cada petición nueva (agente con el guion; calificador
    con un veredicto fijo)."""
    hechas: set[str] = set()
    i = 0
    while not fin.is_set():
        for req in sorted((raiz / "requests").glob("*.json")):
            if req.name in hechas:
                continue
            datos = json.loads(req.read_text("utf-8"))
            vistas.append(datos)
            if datos["purpose"] == "text":
                resp: dict = {"text": '{"cumple": true, "motivo": "cumple la regla"}'}
            else:
                resp, i = pasos[i], i + 1
            (raiz / "responses" / req.name).write_text(
                json.dumps(resp, ensure_ascii=False), "utf-8"
            )
            hechas.add(req.name)
        await asyncio.sleep(0.02)


async def test_modo_puente_con_calificador(tmp_path):
    esc = cargar_escenarios(ids=["legado-01-santa-barbara-imagen"])[0]
    llm = BridgeLLM(str(tmp_path), timeout_seconds=20)
    fin, vistas = asyncio.Event(), []
    tarea = asyncio.create_task(operador(tmp_path, pasos_puente(esc), fin, vistas))
    try:
        res = await ejecutar_escenario(
            esc, modo="puente", llm=llm, calificador=Calificador(llm, "m")
        )
    finally:
        fin.set()
        await tarea
    assert res.estado == "ok", [c.as_dict() for c in res.chequeos if c.ok is False]
    libres = [c for c in res.chequeos if c.categoria == "regla:libre"]
    assert libres and all(c.ok is True for c in libres)
    agente = [v for v in vistas if v["purpose"] == "agent"]
    assert len(agente) == 6 and len(vistas) == 6 + len(libres)
    # El operador del puente nunca ve la credencial del turno ni datos internos.
    texto = json.dumps(vistas, ensure_ascii=False)
    assert "evalturno." not in texto and "owner_phone" not in texto and "min_price" not in texto
    assert sum(t.tokens_in for t in res.turnos) == 7 * 3


# Escenario con una falla CONOCIDA a propósito (la batería real ya no tiene ninguna: corrigió
# legado-13): el informe y la CLI deben marcarla como «conocida», sin contarla como falla.
CONOCIDA = (
    "id: prueba-conocida\ntitulo: x\nahora: 2026-11-24T10:00:00-05:00\n"
    "inmobiliarias: [{clave: a, nombre: A}]\n"
    "turnos:\n  - cliente: hola\n    guion: [{texto: hola}]\n"
    "    espera:\n      herramientas: [{nombre: buscar_propiedades}]\n"
    "    falla_conocida: {claves: ['herramienta:buscar_propiedades'], nota: sin búsqueda}\n"
)


def _conocida(tmp_path: Path) -> Path:
    tmp_path.mkdir(parents=True, exist_ok=True)
    (tmp_path / "prueba-conocida.yaml").write_text(CONOCIDA, "utf-8")
    return tmp_path


def test_informe_json_y_consola(tmp_path):
    esc = cargar_escenarios(_conocida(tmp_path))[0]
    res = asyncio.run(ejecutar_escenario(esc))
    datos = informe_json([res], "guion")
    assert datos["escenarios"] == 1 and datos["conocidas"] == 1 and datos["fallas"] == 0
    assert datos["por_regla"]["herramienta"]["conocidas"] == 1
    turno = datos["detalle"][0]["turnos"][0]
    assert turno["herramientas"] == [] and "ms" in turno
    consola = texto_consola([res], "guion")
    assert "CONOCIDA" in consola and "nota:" in consola


def test_cli_lista_corre_y_guarda_json(tmp_path, capsys):
    assert main(["--listar"]) == 0
    assert "nuevo-01-memoria-larga" in capsys.readouterr().out
    salida = tmp_path / "informe.json"
    directorio = _conocida(tmp_path / "esc")
    assert main(["--dir", str(directorio), "--json", str(salida)]) == 0
    datos = json.loads(salida.read_text("utf-8"))
    assert datos["modo"] == "guion" and datos["detalle"][0]["estado"] == "conocida"


def test_cli_falla_inesperada_sale_con_1(tmp_path):
    (tmp_path / "prueba-falla.yaml").write_text(
        "id: prueba-falla\ntitulo: x\nahora: 2026-11-24T10:00:00-05:00\n"
        "inmobiliarias: [{clave: a, nombre: A}]\n"
        "turnos:\n  - cliente: hola\n    guion: [{texto: hola}]\n"
        "    espera: {texto_obligatorio: ['adiós']}\n",
        "utf-8",
    )
    assert main(["--dir", str(tmp_path)]) == 1


def test_cli_modos_sin_configuracion(monkeypatch, capsys):
    assert main(["--modo", "puente"]) == 2
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    assert main(["--modo", "gemini"]) == 0
    assert "omitido" in capsys.readouterr().out


@pytest.mark.skipif(
    not os.environ.get("GOOGLE_API_KEY"), reason="sin GOOGLE_API_KEY: modo gemini omitido"
)
async def test_modo_gemini_real():
    esc = cargar_escenarios(ids=["legado-09-presupuesto-600m"])[0]
    res = await ejecutar_escenario(esc, modo="gemini", llm=GeminiLLM(os.environ["GOOGLE_API_KEY"]))
    # Con un modelo real solo se exige que la corrida termine y mida consumo; el resultado
    # (aciertos) es lo que se revisa en el informe.
    assert len(res.turnos) == 1 and res.turnos[0].tokens_in > 0
