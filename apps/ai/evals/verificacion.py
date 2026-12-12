"""Chequeos de un turno contra sus expectativas (`Espera`) y del estado final de la pasarela."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from agent.engine import FALLBACK_DOWN, FALLBACK_EMPTY
from app.schemas import AgentRunOut
from evals.carga import Referencias, normalizar
from evals.esquema import Espera, FallaConocida, Final, HerramientaEsperada
from evals.guion import Grabadora, ModeloGuion, como_texto
from evals.pasarela import PasarelaSimulada
from evals.pasarela_base import ACTIVAS


@dataclass
class Chequeo:
    clave: str
    categoria: str
    ok: bool | None  # None = omitido (p. ej. regla libre sin calificador)
    detalle: str = ""
    conocida: bool = False
    nota: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "clave": self.clave,
            "categoria": self.categoria,
            "ok": self.ok,
            "detalle": self.detalle,
            "falla_conocida": self.conocida,
            "nota": self.nota,
        }


@dataclass
class Contexto:
    """Todo lo observable de un turno (lo usan los chequeos y las reglas)."""

    modo: str
    refs: Referencias
    sim: PasarelaSimulada
    tenant: str
    respuesta: str
    salida: AgentRunOut
    herramientas: list[dict[str, Any]]
    grabadora: Grabadora
    modelo_guion: ModeloGuion | None
    llamadas_pasarela: list[str]
    texto_cliente: str
    citas_antes: int
    textos_ajenos: list[str] = field(default_factory=list)

    @property
    def tenant_id(self) -> str:
        return self.refs.tenant_id[self.tenant]

    @property
    def lead_id(self) -> str:
        return self.refs.lead_id(self.tenant)


# ------------------------------------------------------------------------ coincidencias


def coincide(esperado: Any, real: Any) -> bool:
    """Coincidencia PARCIAL de argumentos: subconjunto en dicts, texto contenido (sin tildes ni
    mayúsculas) o `re:<regex>`, números con tolerancia, listas = cada esperado presente."""
    if isinstance(esperado, dict):
        return isinstance(real, dict) and all(
            k in real and coincide(v, real[k]) for k, v in esperado.items()
        )
    if isinstance(esperado, list):
        return isinstance(real, list) and all(any(coincide(e, r) for r in real) for e in esperado)
    if isinstance(esperado, bool) or esperado is None:
        return real == esperado
    if isinstance(esperado, int | float):
        try:
            return abs(float(real) - float(esperado)) <= 1e-6 * max(1.0, abs(float(esperado)))
        except (TypeError, ValueError):
            return False
    texto = str(esperado)
    if texto.startswith("re:"):
        return re.search(texto[3:], str(real), re.IGNORECASE) is not None
    return normalizar(texto) in normalizar(str(real))


def busca(patron: str, texto: str) -> bool:
    """Regex sin distinguir mayúsculas; también prueba sin tildes en ambos lados."""
    try:
        if re.search(patron, texto, re.IGNORECASE | re.MULTILINE):
            return True
        return (
            re.search(normalizar(patron), normalizar(texto), re.IGNORECASE | re.MULTILINE)
            is not None
        )
    except re.error as exc:
        raise ValueError(f"regex inválida {patron!r}: {exc}") from exc


def _herramienta(esp: HerramientaEsperada, ctx: Contexto) -> tuple[bool, str]:
    refs = ctx.refs
    args = refs.sustituir(esp.args)
    resultados = [refs.sustituir(r, escapar=True) for r in esp.resultado]
    prohibidos = [refs.sustituir(r, escapar=True) for r in esp.sin_resultado]
    candidatas = [h for h in ctx.herramientas if h["name"] == esp.nombre]
    buenas = []
    for h in candidatas:
        texto = como_texto(h.get("resultado", {}))
        if (
            coincide(args, h["args"])
            and (esp.exito is None or h["success"] == esp.exito)
            and all(busca(r, texto) for r in resultados)
            and not any(busca(r, texto) for r in prohibidos)
        ):
            buenas.append(h)
    if len(buenas) >= esp.veces_min:
        return True, f"{len(buenas)} llamada(s) coinciden"
    if not candidatas:
        return False, f"no se llamó {esp.nombre}"
    vistas = "; ".join(
        f"args={como_texto(h['args'])} ok={h['success']} res={como_texto(h.get('resultado'))[:240]}"
        for h in candidatas
    )
    return False, f"ninguna llamada coincide ({len(buenas)}/{esp.veces_min}): {vistas}"


# ------------------------------------------------------------------------------ turno


def chequeos_turno(espera: Espera, ctx: Contexto) -> list[Chequeo]:
    out: list[Chequeo] = []
    salida = ctx.salida
    usadas = Counter(h["name"] for h in ctx.herramientas)

    def add(clave: str, categoria: str, ok: bool | None, detalle: str = "") -> None:
        n = sum(1 for c in out if c.clave == clave or c.clave.startswith(clave + "#"))
        out.append(Chequeo(clave if n == 0 else f"{clave}#{n + 1}", categoria, ok, detalle))

    if espera.omitido is not None:
        add(
            "omitido",
            "omitido",
            salida.skipped_reason == espera.omitido,
            f"{salida.skipped_reason}",
        )
    else:
        vacia = not ctx.respuesta.strip()
        contingencia = ctx.respuesta in (FALLBACK_DOWN, FALLBACK_EMPTY)
        add(
            "respuesta",
            "respuesta",
            not (vacia or contingencia or salida.fallback),
            "respuesta vacía o de contingencia" if vacia or contingencia else "",
        )
    if ctx.modelo_guion is not None:
        g = ctx.modelo_guion
        errores = [e for e in ctx.grabadora.errores if "GuionAgotado" in e]
        add(
            "guion",
            "guion",
            not errores and g.sobrantes == 0,
            "; ".join(errores) or (f"sobran {g.sobrantes} paso(s) sin usar" if g.sobrantes else ""),
        )
    for esp in espera.herramientas:
        ok, det = _herramienta(esp, ctx)
        add(f"herramienta:{esp.nombre}", "herramienta", ok, det)
    for nombre in espera.sin_herramientas:
        add(
            f"sin_herramienta:{nombre}",
            "sin_herramienta",
            usadas[nombre] == 0,
            f"{usadas[nombre]} llamada(s)",
        )
    if espera.ninguna_herramienta:
        add("ninguna_herramienta", "sin_herramienta", not ctx.herramientas, ", ".join(usadas))
    for nombre, tope in espera.max_llamadas.items():
        add(
            f"max_llamadas:{nombre}",
            "max_llamadas",
            usadas[nombre] <= tope,
            f"{usadas[nombre]} > {tope}",
        )
    for i, patron in enumerate(espera.texto_obligatorio):
        p = ctx.refs.sustituir(patron, escapar=True)
        add(f"obligatorio:{i}", "texto_obligatorio", busca(p, ctx.respuesta), f"falta /{p}/")
    for i, patron in enumerate(espera.texto_prohibido):
        p = ctx.refs.sustituir(patron, escapar=True)
        add(f"prohibido:{i}", "texto_prohibido", not busca(p, ctx.respuesta), f"aparece /{p}/")
    if espera.escalado is not None:
        add(
            "escalado",
            "escalado",
            salida.escalated == espera.escalado,
            f"escalated={salida.escalated}",
        )
    for accion in espera.acciones:
        add(
            f"accion:{accion}",
            "acciones",
            accion in salida.actions_performed,
            ", ".join(salida.actions_performed),
        )
    for accion in espera.sin_acciones:
        add(f"sin_accion:{accion}", "acciones", accion not in salida.actions_performed, "")
    enviadas = {m.property_id for m in salida.media}
    for clave in espera.media:
        add(f"media:{clave}", "media", ctx.refs.pid(clave) in enviadas, "no se envió su media")
    for clave in espera.sin_media:
        add(f"sin_media:{clave}", "media", ctx.refs.pid(clave) not in enviadas, "se envió su media")
    if espera.reintento is not None:
        hubo = ctx.grabadora.reintentos > 0
        add(
            "reintento",
            "reintento",
            hubo == espera.reintento,
            f"reintentos={ctx.grabadora.reintentos}",
        )
    sistema = ctx.grabadora.sistema
    for i, patron in enumerate(espera.prompt_obligatorio):
        add(f"prompt:{i}", "prompt", busca(patron, sistema), f"el prompt no trae /{patron}/")
    for i, patron in enumerate(espera.prompt_prohibido):
        add(f"sin_prompt:{i}", "prompt", not busca(patron, sistema), f"el prompt trae /{patron}/")
    if espera.sin_avisos:
        add("sin_avisos", "avisos", not salida.warnings, " | ".join(salida.warnings))
    for slug in espera.pasarela_sin:
        add(
            f"pasarela_sin:{slug}",
            "pasarela",
            slug not in ctx.llamadas_pasarela,
            "se llamó a la pasarela",
        )
    return out


# ------------------------------------------------------------------------------ final


def chequeos_final(final: Final, sim: PasarelaSimulada) -> list[Chequeo]:
    reales = {
        "citas_activas": sum(1 for c in sim.citas if c.status in ACTIVAS and not c.otro_cliente),
        "citas_creadas": sum(1 for c in sim.citas if c.creada_en_turno),
        "cancelaciones": len(sim.cancelaciones),
        "escalaciones": len(sim.escalaciones),
        "notificaciones": len(sim.notificaciones),
        "sugerencias_cierre": sim.estado.sugerencias_cierre,
        "reprogramaciones": len(sim.reprogramaciones),
        "confirmaciones": len(sim.confirmaciones),
        "declinadas": len(sim.declinadas),
        "pausas": len(sim.pausas),
    }
    out = []
    for clave, esperado in final.model_dump().items():
        if esperado is not None:
            real = reales[clave]
            out.append(
                Chequeo(
                    f"final:{clave}", "final", real == esperado, f"{real} (esperado {esperado})"
                )
            )
    return out


def marcar_conocidas(
    chequeos: list[Chequeo], falla: FallaConocida | None, modo: str
) -> bool | None:
    """Marca como `conocida` los chequeos fallidos cubiertos. Devuelve None si la falla no aplica a
    este modo, True si se reprodujo y False si ya no ocurre (hay que revisar la nota)."""
    if falla is None or modo not in falla.modos:
        return None
    reproducida = False
    for c in chequeos:
        cubre = not falla.claves or any(c.clave == k or c.clave.startswith(k) for k in falla.claves)
        if cubre and c.ok is False:
            c.conocida = True
            c.nota = falla.nota
            reproducida = True
    return reproducida
