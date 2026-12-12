"""Carga de escenarios YAML, identificadores deterministas y referencias `{tipo:clave}`."""

from __future__ import annotations

import re
import unicodedata
import uuid
from pathlib import Path
from typing import Any

import yaml

from evals.esquema import Escenario, Inmobiliaria, Propiedad

DIRECTORIO = Path(__file__).parent / "escenarios"
COMUN = "_comun"  # inmobiliarias base reutilizables: `base: <nombre>` en el escenario
_ESPACIO = uuid.UUID("6f1c2d9e-3a4b-4c5d-8e6f-0a1b2c3d4e5f")
_REF = re.compile(r"\{(id|ref|titulo|direccion):([\w-]+)\}")


def uid(*partes: str) -> str:
    """UUID estable a partir de un nombre (mismo escenario = mismos ids en cada corrida)."""
    return str(uuid.uuid5(_ESPACIO, "/".join(partes)))


def normalizar(texto: str) -> str:
    """Minúsculas y sin tildes (comparaciones tolerantes)."""
    base = unicodedata.normalize("NFD", texto)
    return "".join(c for c in base if unicodedata.category(c) != "Mn").lower()


class Referencias:
    """Ids de inmobiliarias, propiedades, lead y conversación de UN escenario."""

    def __init__(self, esc: Escenario) -> None:
        self.escenario = esc
        self.tenants: dict[str, Inmobiliaria] = {i.clave: i for i in esc.inmobiliarias}
        self.tenant_id = {i.clave: uid(esc.id, "tenant", i.clave) for i in esc.inmobiliarias}
        self.propiedades: dict[str, tuple[str, Propiedad]] = {}
        for inmo in esc.inmobiliarias:
            for p in inmo.propiedades:
                self.propiedades[p.clave] = (inmo.clave, p)

    def pid(self, clave: str) -> str:
        return uid(self.escenario.id, "prop", clave)

    def lead_id(self, tenant: str) -> str:
        return uid(self.escenario.id, "lead", tenant)

    def conversacion_id(self, tenant: str) -> str:
        return uid(self.escenario.id, "conv", tenant)

    def por_id(self, pid: str) -> tuple[str, Propiedad] | None:
        for clave, par in self.propiedades.items():
            if self.pid(clave) == pid:
                return par
        return None

    def valor(self, tipo: str, clave: str) -> str:
        if clave not in self.propiedades:
            raise KeyError(f"referencia a propiedad desconocida: {clave}")
        prop = self.propiedades[clave][1]
        return {
            "id": self.pid(clave),
            "ref": prop.codigo,
            "titulo": prop.titulo,
            "direccion": prop.direccion or "",
        }[tipo]

    def sustituir(self, valor: Any, *, escapar: bool = False) -> Any:
        """Reemplaza `{id:x}`… en textos, listas y diccionarios (`escapar` para regex)."""
        if isinstance(valor, str):

            def repl(m: re.Match[str]) -> str:
                v = self.valor(m.group(1), m.group(2))
                return re.escape(v) if escapar else v

            return _REF.sub(repl, valor)
        if isinstance(valor, list):
            return [self.sustituir(v, escapar=escapar) for v in valor]
        if isinstance(valor, dict):
            return {k: self.sustituir(v, escapar=escapar) for k, v in valor.items()}
        return valor


def _con_base(inmo: dict[str, Any], carpeta: Path) -> dict[str, Any]:
    """`base: x` toma `_comun/x.yaml` y le aplica encima lo del escenario (propiedades por
    `clave`: las del escenario reemplazan a las de la base con la misma clave o se agregan)."""
    nombre = inmo.pop("base", None)
    if not nombre:
        return inmo
    base = yaml.safe_load((carpeta / COMUN / f"{nombre}.yaml").read_text("utf-8"))
    propias = {p["clave"]: p for p in inmo.pop("propiedades", [])}
    quitar = set(inmo.pop("sin_propiedades", []))
    props = [propias.pop(p["clave"], p) for p in base.pop("propiedades", [])]
    props = [p for p in props if p["clave"] not in quitar] + list(propias.values())
    return {**base, **inmo, "propiedades": props}


def cargar_archivo(ruta: Path) -> Escenario:
    try:
        datos = yaml.safe_load(ruta.read_text("utf-8"))
        if isinstance(datos, dict):
            datos["inmobiliarias"] = [
                _con_base(dict(i), ruta.parent) for i in datos.get("inmobiliarias") or []
            ]
        esc = Escenario.model_validate(datos)
    except Exception as exc:
        raise ValueError(f"{ruta.name}: escenario inválido: {exc}") from exc
    if esc.id != ruta.stem:
        raise ValueError(f"{ruta.name}: el id ({esc.id}) debe coincidir con el nombre del archivo")
    return esc


def cargar_escenarios(
    directorio: Path | None = None,
    *,
    ids: list[str] | None = None,
    etiquetas: list[str] | None = None,
) -> list[Escenario]:
    """Todos los escenarios del directorio (orden alfabético), filtrados por id o etiqueta."""
    rutas = sorted((directorio or DIRECTORIO).glob("*.yaml"))
    escenarios = [cargar_archivo(r) for r in rutas]
    if ids:
        faltan = set(ids) - {e.id for e in escenarios}
        if faltan:
            raise ValueError(f"escenarios inexistentes: {', '.join(sorted(faltan))}")
        escenarios = [e for e in escenarios if e.id in ids]
    if etiquetas:
        escenarios = [e for e in escenarios if set(etiquetas) & set(e.etiquetas)]
    return escenarios
