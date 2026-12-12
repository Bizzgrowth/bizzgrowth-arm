"""Informe de la corrida: resumen en consola y detalle completo en JSON."""

from __future__ import annotations

import datetime as dt
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from evals.ejecutor import ResultadoEscenario

ETIQUETA = {"ok": "OK      ", "conocida": "CONOCIDA", "falla": "FALLA   "}


def por_regla(resultados: list[ResultadoEscenario]) -> dict[str, dict[str, int]]:
    """Aciertos por categoría de chequeo (herramienta, texto_prohibido, regla:<tipo>…)."""
    tabla: defaultdict[str, Counter[str]] = defaultdict(Counter)
    for r in resultados:
        for c in r.chequeos:
            fila = tabla[c.categoria]
            fila["total"] += 1
            if c.ok is None:
                fila["omitidos"] += 1
            elif c.ok:
                fila["aciertos"] += 1
            elif c.conocida:
                fila["conocidas"] += 1
            else:
                fila["fallas"] += 1
    return {k: dict(v) for k, v in sorted(tabla.items())}


def resumen(resultados: list[ResultadoEscenario], modo: str) -> dict[str, Any]:
    estados = Counter(r.estado for r in resultados)
    return {
        "modo": modo,
        "fecha": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "escenarios": len(resultados),
        "ok": estados["ok"],
        "conocidas": estados["conocida"],
        "fallas": estados["falla"],
        "chequeos": sum(len(r.chequeos) for r in resultados),
        "aciertos": sum(1 for r in resultados for c in r.chequeos if c.ok),
        "omitidos": sum(1 for r in resultados for c in r.chequeos if c.ok is None),
        "ms": sum(r.ms for r in resultados),
        "tokens_in": sum(t.tokens_in for r in resultados for t in r.turnos),
        "tokens_out": sum(t.tokens_out for r in resultados for t in r.turnos),
        "por_regla": por_regla(resultados),
    }


def informe_json(resultados: list[ResultadoEscenario], modo: str) -> dict[str, Any]:
    return {**resumen(resultados, modo), "detalle": [r.as_dict() for r in resultados]}


def guardar_json(resultados: list[ResultadoEscenario], modo: str, ruta: Path) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    datos = informe_json(resultados, modo)
    ruta.write_text(json.dumps(datos, ensure_ascii=False, indent=2, default=str), "utf-8")


def texto_consola(resultados: list[ResultadoEscenario], modo: str, *, detalle: bool = False) -> str:
    lineas = [f"Evaluaciones del asistente — modo {modo}", ""]
    for r in resultados:
        cs = r.chequeos
        evaluados = [c for c in cs if c.ok is not None]
        aciertos = sum(1 for c in evaluados if c.ok)
        usadas = Counter(h["name"] for t in r.turnos for h in t.herramientas)
        tokens = sum(t.tokens_in + t.tokens_out for t in r.turnos)
        herr = ", ".join(f"{k}×{v}" for k, v in usadas.items()) or "sin herramientas"
        lineas.append(
            f"{ETIQUETA[r.estado]} {r.id:<42} {aciertos:>3}/{len(evaluados):<3} "
            f"{r.ms:>6} ms  {tokens:>6} tok  {herr}"
        )
        for c in cs:
            if c.ok is False or (detalle and c.ok is None):
                marca = "conocida" if c.conocida else ("omitido" if c.ok is None else "FALLA")
                turno = next((t.numero for t in r.turnos if any(c is x for x in t.chequeos)), None)
                donde = f"turno {turno}" if turno else "final"
                lineas.append(f"    - [{marca}] {donde} {c.clave}: {c.detalle[:300]}")
                if c.conocida and c.nota:
                    lineas.append(f"      nota: {c.nota[:300]}")
        lineas.extend(f"    ! {a}" for a in r.avisos)
    res = resumen(resultados, modo)
    lineas += [
        "",
        "Por regla (aciertos/evaluados; conocidas; omitidas):",
    ]
    for cat, fila in res["por_regla"].items():
        evaluados = fila.get("total", 0) - fila.get("omitidos", 0)
        lineas.append(
            f"  {cat:<34} {fila.get('aciertos', 0):>4}/{evaluados:<4} "
            f"conocidas {fila.get('conocidas', 0):<3} omitidas {fila.get('omitidos', 0)}"
        )
    lineas += [
        "",
        f"Escenarios: {res['escenarios']} · OK {res['ok']} · fallas conocidas {res['conocidas']} · "
        f"fallas {res['fallas']} · chequeos {res['aciertos']}/{res['chequeos'] - res['omitidos']} "
        f"· {res['ms']} ms · tokens {res['tokens_in']}+{res['tokens_out']}",
    ]
    return "\n".join(lineas)
