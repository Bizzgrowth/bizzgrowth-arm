"""Línea de comandos: `uv run python -m evals [--modo guion|puente|gemini|deepseek] …`.

`deepseek` = el proveedor de producción (clave en DEEPSEEK_API_KEY o en apps/ai/.env).

Toda la configuración va por argumentos (no hay variables de entorno nuevas). La única que se
lee es la que ya existe, `GOOGLE_API_KEY`, como valor por defecto de `--api-key` en modo gemini.
Código de salida: 0 sin fallas inesperadas (o modo omitido), 1 con fallas, 2 por uso inválido.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
from pathlib import Path

from agent.bridge import BridgeLLM
from agent.engine import LLM, GeminiLLM
from agent.providers.openai_compat import DEEPSEEK_DEFAULT_MODEL, OpenAICompatLLM
from evals.calificador import Calificador
from evals.carga import cargar_escenarios
from evals.ejecutor import MODELO_POR_DEFECTO, ResultadoEscenario, ejecutar_escenario
from evals.esquema import Modo
from evals.informe import guardar_json, texto_consola


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="python -m evals", description="Batería de evaluaciones del asistente."
    )
    p.add_argument("--modo", choices=["guion", "puente", "gemini", "deepseek"], default="guion")
    p.add_argument("--escenario", action="append", default=[], help="id (repetible)")
    p.add_argument("--etiqueta", action="append", default=[], help="filtra por etiqueta")
    p.add_argument("--dir", type=Path, default=None, help="carpeta de escenarios YAML")
    p.add_argument("--json", type=Path, default=None, help="guarda el informe completo en JSON")
    p.add_argument("--detalle", action="store_true", help="lista también los chequeos omitidos")
    p.add_argument("--modelo", default=MODELO_POR_DEFECTO, help="modelo del agente")
    p.add_argument("--modelo-calificador", default=None, help="modelo del calificador")
    p.add_argument("--sin-calificador", action="store_true", help="no evalúa reglas `libre`")
    p.add_argument("--api-key", default=None, help="clave de Gemini (por defecto GOOGLE_API_KEY)")
    p.add_argument("--puente-dir", type=Path, default=None, help="carpeta del proveedor puente")
    p.add_argument("--puente-timeout", type=float, default=300.0, help="segundos por respuesta")
    p.add_argument("--listar", action="store_true", help="solo lista los escenarios")
    return p


def construir_llm(args: argparse.Namespace) -> tuple[LLM | None, str | None]:
    """Modelo del modo elegido, o (None, motivo) si el modo no se puede correr."""
    if args.modo == "guion":
        return None, None
    if args.modo == "puente":
        if not args.puente_dir:
            return None, "el modo puente necesita --puente-dir"
        return BridgeLLM(str(args.puente_dir), args.puente_timeout), None
    if args.modo == "deepseek":
        clave = args.api_key or os.environ.get("DEEPSEEK_API_KEY") or _clave_env("DEEPSEEK_API_KEY")
        if not clave:
            return None, "omitido: no hay DEEPSEEK_API_KEY ni --api-key"
        if args.modelo == MODELO_POR_DEFECTO:
            args.modelo = DEEPSEEK_DEFAULT_MODEL
        return OpenAICompatLLM(clave, profile="deepseek"), None
    clave = args.api_key or os.environ.get("GOOGLE_API_KEY")
    if not clave:
        return None, "omitido: no hay GOOGLE_API_KEY ni --api-key"
    return GeminiLLM(clave), None


def _clave_env(nombre: str) -> str | None:
    """Lee UNA clave de apps/ai/.env sin cargar el resto al entorno (nunca se imprime)."""
    env = Path(__file__).resolve().parents[1] / ".env"
    if not env.is_file():
        return None
    for linea in env.read_text(encoding="utf-8").splitlines():
        if linea.startswith(f"{nombre}="):
            return linea.split("=", 1)[1].strip() or None
    return None


async def correr(args: argparse.Namespace, llm: LLM | None) -> list[ResultadoEscenario]:
    escenarios = cargar_escenarios(args.dir, ids=args.escenario, etiquetas=args.etiqueta)
    calificador = None
    if llm is not None and not args.sin_calificador:
        calificador = Calificador(llm, args.modelo_calificador or args.modelo)
    modo: Modo = args.modo
    resultados = []
    for esc in escenarios:
        resultados.append(
            await ejecutar_escenario(
                esc, modo=modo, llm=llm, calificador=calificador, modelo=args.modelo
            )
        )
    return resultados


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    # El motor registra errores esperados (p. ej. un guion que se agota): solo avisos graves.
    logging.basicConfig(level=logging.CRITICAL)
    if args.listar:
        for esc in cargar_escenarios(args.dir, ids=args.escenario, etiquetas=args.etiqueta):
            print(f"{esc.id:<42} {len(esc.turnos):>2} turno(s)  {esc.titulo}")
        return 0
    llm, motivo = construir_llm(args)
    if motivo:
        print(motivo)
        return 0 if motivo.startswith("omitido") else 2
    resultados = asyncio.run(correr(args, llm))
    print(texto_consola(resultados, args.modo, detalle=args.detalle))
    if args.json:
        guardar_json(resultados, args.modo, args.json)
        print(f"Informe JSON: {args.json}")
    return 1 if any(r.estado == "falla" for r in resultados) else 0
