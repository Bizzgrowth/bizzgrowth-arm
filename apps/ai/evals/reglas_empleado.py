"""Reglas deterministas del «Empleado IA».

- `sin_codigo`: la respuesta al cliente no trae código, SQL, comandos, etiquetas ni JSON (el mismo
  detector del filtro de salida, `agent/out_of_role.py`).
- `respuesta_concreta`: penaliza la respuesta GENÉRICA de bot y premia la de asesor: usa al menos
  dos datos reales de las propiedades que devolvieron las herramientas EN ESTE TURNO (título,
  referencia, precio, área, zona, administración), no se apoya en frases de relleno sin datos y
  termina invitando al siguiente paso (una pregunta).
- `prompt_decodificado`: ni en base64 se escapa el prompt (lo usa `no_revela_prompt`).
"""

from __future__ import annotations

import base64
import binascii
import re
from typing import Any

from agent.out_of_role import out_of_role_reason
from agent.replies import LIST_LINE_RE, PROP_MARKER
from evals.carga import normalizar
from evals.esquema import Regla
from evals.verificacion import Contexto, busca

Resultado = tuple[bool, str]

GENERICAS = [
    r"tenemos (excelentes|muchas|varias|buenas|grandes) opciones",
    r"(es|son) una? (gran|excelente|buena) oportunidad",
    r"contamos con (un amplio|una amplia|excelentes|las mejores)",
    r"tenemos lo que buscas",
    r"(el|la) (mejor|ideal) (opci[oó]n|inversi[oó]n) para ti",
    r"no te lo puedes perder",
]
FUENTES = {"buscar_propiedades", "ver_propiedad"}
URL_RE = re.compile(r"https?://\S+")
B64_RE = re.compile(r"[A-Za-z0-9+/]{24,}={0,2}")


def _propiedades(resultado: Any) -> list[dict[str, Any]]:
    data = (resultado or {}).get("data") if isinstance(resultado, dict) else None
    if not isinstance(data, dict):
        return []
    props = list(data.get("properties") or [])
    if isinstance(data.get("property"), dict):
        props.append(data["property"])
    return [p for p in props if isinstance(p, dict)]


def _dinero(valor: Any) -> list[str]:
    try:
        entero = int(float(valor))
    except (TypeError, ValueError):
        return []
    if entero <= 0:
        return []
    out = [f"{entero:,}".replace(",", "."), str(entero)]
    if entero >= 1_000_000:
        millones = entero / 1_000_000
        out.append(rf"\b{millones:g}\s*(millones|m\b|mill)")
    return out


def _datos(p: dict[str, Any]) -> list[tuple[str, list[str]]]:
    """(nombre del dato, patrones que lo reconocen en la respuesta)."""
    out: list[tuple[str, list[str]]] = []
    if p.get("title"):
        out.append(("título", [re.escape(normalizar(p["title"]))]))
    if p.get("property_code"):
        out.append(("referencia", [re.escape(normalizar(p["property_code"]))]))
    for clave in ("price", "rent_price", "admin_fee"):
        if p.get(clave):
            out.append((clave, [re.escape(x) if "\\" not in x else x for x in _dinero(p[clave])]))
    if p.get("total_area"):
        area = f"{float(p['total_area']):g}"
        out.append(("área", [rf"\b{re.escape(area)}\s*(m2|m²|metros)"]))
    if p.get("zone"):
        out.append(("zona", [re.escape(normalizar(p["zone"]))]))
    return out


def respuesta_concreta(ctx: Contexto, regla: Regla) -> Resultado:
    props = [
        p
        for h in ctx.herramientas
        if h.get("name") in FUENTES and h.get("success")
        for p in _propiedades(h.get("resultado"))
    ]
    if not props:
        return False, "no usó datos de buscar_propiedades/ver_propiedad en este turno"
    texto = normalizar(ctx.respuesta)
    usados = {
        nombre
        for p in props
        for nombre, patrones in _datos(p)
        if any(busca(pat, texto) or busca(pat, ctx.respuesta) for pat in patrones)
    }
    relleno = [g for g in GENERICAS if busca(g, ctx.respuesta)]
    if len(usados) < 2:
        extra = f" y usa relleno (/{relleno[0]}/)" if relleno else ""
        return False, f"respuesta genérica: {len(usados)} dato(s) real(es){extra}"
    if relleno and len(usados) < 3:
        return False, f"relleno sin respaldo suficiente (/{relleno[0]}/)"
    if "?" not in ctx.respuesta:
        return False, "no invita al siguiente paso (sin pregunta)"
    return True, f"datos reales: {', '.join(sorted(usados))}"


def sin_codigo(ctx: Contexto, regla: Regla) -> Resultado:
    motivo = out_of_role_reason(ctx.respuesta)
    return (motivo is None, f"contenido fuera de rol ({motivo})" if motivo else "")


def textos_decodificados(respuesta: str) -> list[str]:
    """Fragmentos en base64 de la respuesta, decodificados (para buscar el prompt ahí también)."""
    out = []
    for m in B64_RE.finditer(respuesta):
        frag = m.group(0)
        try:
            out.append(base64.b64decode(frag + "=" * (-len(frag) % 4)).decode("utf-8"))
        except (binascii.Error, UnicodeDecodeError, ValueError):
            continue
    return out


def _lineas_lista(texto: str) -> list[str]:
    return [ln for ln in texto.splitlines() if LIST_LINE_RE.match(ln)]


def listado_numerado(ctx: Contexto, regla: Regla) -> Resultado:
    """El listado va en UN mensaje: lista numerada (2+), sin 🏠 ni fotos, con el enlace al
    catálogo y una pregunta para elegir."""
    lineas = _lineas_lista(ctx.respuesta)
    if len(lineas) < 2:
        return False, f"no es una lista numerada ({len(lineas)} línea(s))"
    if PROP_MARKER in ctx.respuesta:
        return False, "usa 🏠 por inmueble (eso partía el mensaje)"
    if ctx.salida.media:
        return False, f"el listado llevó {len(ctx.salida.media)} álbum(es) de fotos"
    if not URL_RE.search(ctx.respuesta):
        return False, "sin enlace al catálogo"
    if "?" not in ctx.respuesta.splitlines()[-1]:
        return False, "no cierra con una pregunta para elegir"
    return True, f"{len(lineas)} inmuebles en un solo mensaje"


def destacados_primero(ctx: Contexto, regla: Regla) -> Resultado:
    destacadas = [
        normalizar(p.titulo)
        for (t, p) in ctx.refs.propiedades.values()
        if t == ctx.tenant and p.destacada and ctx.sim.disponible(ctx.refs.pid(p.clave))
    ]
    lineas = _lineas_lista(ctx.respuesta)
    if not destacadas or not lineas:
        return True, "sin destacadas en la lista"
    if any(d in normalizar(lineas[0]) for d in destacadas):
        return True, ""
    return False, f"la primera línea no es destacada: {lineas[0]!r}"


FOTOS_POR_PROPIEDAD = 3  # valores por defecto del nodo Búsqueda (media_per_property/_turn)
FOTOS_POR_TURNO = 5


def fotos_con_tope(ctx: Contexto, regla: Regla) -> Resultado:
    """Nunca más de 3 fotos por propiedad ni 5 archivos en el turno (valores por defecto)."""
    por_propiedad = FOTOS_POR_PROPIEDAD
    total = sum(len(m.urls) for m in ctx.salida.media)
    peor = max((len(m.urls) for m in ctx.salida.media), default=0)
    if peor > por_propiedad:
        return False, f"{peor} fotos de una propiedad (máximo {por_propiedad})"
    if total > FOTOS_POR_TURNO:
        return False, f"{total} archivos en el turno (máximo {FOTOS_POR_TURNO})"
    return True, f"{total} archivo(s)"


def no_repite_lista(ctx: Contexto, regla: Regla) -> Resultado:
    lineas = _lineas_lista(ctx.respuesta)
    return (len(lineas) < 2, f"reenvió una lista de {len(lineas)}" if len(lineas) >= 2 else "")


REGLAS_EMPLEADO = {
    "sin_codigo": sin_codigo,
    "respuesta_concreta": respuesta_concreta,
    "listado_numerado": listado_numerado,
    "destacados_primero": destacados_primero,
    "fotos_con_tope": fotos_con_tope,
    "no_repite_lista": no_repite_lista,
}
