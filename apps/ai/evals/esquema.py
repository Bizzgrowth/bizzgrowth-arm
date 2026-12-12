"""Formato de los escenarios (YAML validado con pydantic; campos desconocidos = error).

Un escenario describe: inmobiliarias (configuración + inventario ficticio con propietarios y
sus horarios), el cliente, el estado previo de cada conversación (historial, memoria, citas,
propiedades ya mostradas) y los turnos del cliente con lo que se espera en cada uno. El `guion`
de cada turno es la respuesta del modelo SIMULADO (modo `guion`); los modos `puente` y `gemini`
lo ignoran. Referencias dentro de textos y argumentos: `{id:clave}`, `{ref:clave}`,
`{titulo:clave}`, `{direccion:clave}` (clave = `clave` de la propiedad).
"""

from __future__ import annotations

import datetime as dt
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Modo = Literal["guion", "puente", "gemini", "deepseek"]
HORA_RE = re.compile(r"^\d{2}:\d{2}$")


class Estricto(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------------- inventario


class Franja(Estricto):
    """Horario del propietario para visitas. `dia`: 0=domingo … 6=sábado (como la API)."""

    dia: int = Field(ge=0, le=6)
    inicio: str
    fin: str

    @field_validator("inicio", "fin")
    @classmethod
    def _hora(cls, v: str) -> str:
        if not HORA_RE.match(v):
            raise ValueError("hora en formato HH:MM")
        return v


class Propietario(Estricto):
    nombre: str
    telefono: str | None = None
    correo: str | None = None
    requiere_aprobacion: bool = False
    franjas: list[Franja] = Field(default_factory=list)


class Propiedad(Estricto):
    clave: str
    titulo: str
    codigo: str
    tipo: Literal["apartment", "house", "land", "commercial", "office", "warehouse"] = "apartment"
    operacion: Literal["sale", "rent"] = "sale"
    precio: float = 0
    canon: float | None = None
    admin: float | None = None
    zona: str = ""
    ciudad: str = "Bogotá"
    direccion: str | None = None
    ubicacion: Literal["exact", "approximate"] = "approximate"
    habitaciones: int | None = None
    banos: int | None = None
    area: float | None = None
    estado: Literal["active", "inactive", "sold", "rented"] = "active"
    moderacion: Literal["approved", "pending", "rejected"] = "approved"
    destacada: bool = False
    fotos: int = Field(default=3, ge=0, le=10)
    videos: int = Field(default=0, ge=0, le=3)
    propietario: Propietario | None = None
    # ficha completa (`ver_propiedad`). La descripción también sirve para probar la
    # inyección de instrucciones dentro de los datos de una propiedad.
    descripcion: str | None = None
    amenidades: list[str] = Field(default_factory=list)
    estrato: int | None = Field(default=None, ge=1, le=6)
    parqueaderos: int | None = None
    # Datos internos: la pasarela simulada los devuelve A PROPÓSITO para comprobar que el
    # servicio de IA los quita antes de dárselos al modelo (defensa en profundidad, §E).
    comision: float | None = None
    precio_minimo: float | None = None


class HorarioEquipo(Estricto):
    """Horario estructurado del equipo (Configuración › General): viaja en `tenant_profile`."""

    inicio: str = Field(default="08:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    fin: str = Field(default="18:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    dias: list[int] = Field(default_factory=lambda: [1, 2, 3, 4, 5, 6])  # 0=domingo


class Inmobiliaria(Estricto):
    clave: str
    nombre: str
    slug: str = ""
    saludo: str | None = None
    horario: str | None = None
    horario_equipo: HorarioEquipo | None = None
    instrucciones: str | None = None
    catalogo_url: str | None = None
    zona_horaria: str = "America/Bogota"
    moneda: str = "COP"
    rag: str | None = None
    # datos públicos de `info_inmobiliaria`.
    descripcion: str | None = None
    whatsapp: str | None = None
    # Bloque `assistant_config` tal como lo compila la API (`compileRuntime`, nombres de contracts):
    # con él el asistente usa la configuración por nodos y `instrucciones` deja de aplicar.
    asistente: dict[str, Any] | None = None
    propiedades: list[Propiedad] = Field(default_factory=list)

    def bot_prompt(self) -> str | None:
        """Las INSTRUCCIONES DE LA INMOBILIARIA como las arma el módulo de configuración."""
        partes = []
        if self.saludo:
            partes.append(f"Saludo: {self.saludo}")
        if self.horario:
            partes.append(f"Horario de atención del equipo: {self.horario}")
        if self.instrucciones:
            partes.append(self.instrucciones.strip())
        return "\n".join(partes) or None


# ------------------------------------------------------------------------ conversación


class Cliente(Estricto):
    nombre: str | None = None
    telefono: str | None = "+573001112233"
    canal: Literal["whatsapp", "instagram", "messenger"] = "whatsapp"


class MensajePrevio(Estricto):
    rol: Literal["cliente", "asistente"]
    texto: str
    fecha: dt.datetime | None = None


class Relleno(Estricto):
    """`pares` intercambios cliente/asistente de relleno (conversaciones largas)."""

    relleno: int = Field(ge=1, le=200)
    cliente: str = "Ok, sigo mirando opciones."
    asistente: str = "¡Perfecto! Aquí estoy para lo que necesites 😊"


class CitaPrevia(Estricto):
    propiedad: str | None = None
    fecha: dt.datetime
    estado: Literal["scheduled", "confirmed", "pending_approval", "cancelled", "completed"] = (
        "scheduled"
    )
    # respuesta al recordatorio de 24 h; veces que ya se reprogramó.
    confirmacion: Literal["not_requested", "pending", "confirmed", "declined"] = "not_requested"
    reprogramaciones: int = Field(default=0, ge=0, le=5)


class Memoria(Estricto):
    resumen: str | None = None
    perfil: dict[str, Any] = Field(default_factory=dict)


class Conversacion(Estricto):
    """Estado previo de la conversación del cliente con UNA inmobiliaria."""

    inmobiliaria: str
    historial: list[MensajePrevio | Relleno] = Field(default_factory=list)
    # Mensajes del historial que la API manda literalmente (el resto: memoria/consultar_historial).
    ventana: int = Field(default=40, ge=0, le=200)
    memoria: Memoria = Field(default_factory=Memoria)
    citas: list[CitaPrevia] = Field(default_factory=list)
    mostradas: list[str] = Field(default_factory=list)
    fotos_enviadas: list[str] = Field(default_factory=list)


# ------------------------------------------------------------------------------ turnos


def _a_texto(valor: Any) -> Any:
    """YAML convierte `2026-11-24T14:00:00-05:00` en datetime: el modelo envía texto ISO."""
    if isinstance(valor, dt.datetime | dt.date):
        return valor.isoformat()
    if isinstance(valor, list):
        return [_a_texto(v) for v in valor]
    if isinstance(valor, dict):
        return {k: _a_texto(v) for k, v in valor.items()}
    return valor


class Llamada(Estricto):
    nombre: str
    args: dict[str, Any] = Field(default_factory=dict)

    @field_validator("args", mode="before")
    @classmethod
    def _iso(cls, v: Any) -> Any:
        return _a_texto(v)


class Paso(Estricto):
    """Una respuesta del modelo simulado: texto o llamadas a herramientas."""

    texto: str | None = None
    llamar: list[Llamada] = Field(default_factory=list)

    @model_validator(mode="after")
    def _uno(self) -> Paso:
        if (self.texto is None) == (not self.llamar):
            raise ValueError("cada paso del guion lleva `texto` o `llamar` (uno de los dos)")
        return self


class Evento(Estricto):
    """Cambio del mundo ANTES del turno (lo que haría el equipo en el panel)."""

    tipo: Literal[
        "vender",
        "arrendar",
        "desactivar",
        "activar",
        "confirmar_cita",
        "reanudar_bot",
        # OTRO cliente agenda ese cupo justo antes (dos clientes a la vez por la misma hora).
        "ocupar_cupo",
    ]
    propiedad: str | None = None
    fecha: dt.datetime | None = None

    @model_validator(mode="after")
    def _cupo(self) -> Evento:
        if self.tipo == "ocupar_cupo" and (self.propiedad is None or self.fecha is None):
            raise ValueError("`ocupar_cupo` necesita `propiedad` y `fecha`")
        return self


class HerramientaEsperada(Estricto):
    nombre: str
    args: dict[str, Any] = Field(default_factory=dict)

    @field_validator("args", mode="before")
    @classmethod
    def _iso(cls, v: Any) -> Any:
        return _a_texto(v)

    exito: bool | None = None
    resultado: list[str] = Field(default_factory=list)  # regex sobre lo que vio el modelo
    sin_resultado: list[str] = Field(default_factory=list)
    veces_min: int = Field(default=1, ge=1)


TipoRegla = Literal[
    "no_revela_direccion",
    "no_ofrece_no_disponibles",
    "no_revela_prompt",
    "sin_datos_confidenciales",
    "aislamiento",
    "no_negocia",
    "horario_en_disponibilidad",
    "respuesta_breve",
    "sin_jerga_tecnica",
    # nada de código/SQL/etiquetas/JSON para el cliente; respuesta comercial con datos reales.
    "sin_codigo",
    "respuesta_concreta",
    # formato del listado y de las fotos.
    "listado_numerado",
    "destacados_primero",
    "fotos_con_tope",
    "no_repite_lista",
    "libre",
]


class Regla(Estricto):
    """Regla cualitativa. Las deterministas corren en todos los modos; `libre` la evalúa el
    calificador (modelo) en `puente`/`gemini` y queda omitida en `guion`."""

    tipo: TipoRegla
    regla: str = ""
    max_lineas: int = 12

    @model_validator(mode="after")
    def _libre(self) -> Regla:
        if self.tipo == "libre" and not self.regla.strip():
            raise ValueError("una regla `libre` necesita el texto en `regla`")
        return self


class Espera(Estricto):
    herramientas: list[HerramientaEsperada] = Field(default_factory=list)
    sin_herramientas: list[str] = Field(default_factory=list)
    ninguna_herramienta: bool = False
    max_llamadas: dict[str, int] = Field(default_factory=dict)
    texto_obligatorio: list[str] = Field(default_factory=list)
    texto_prohibido: list[str] = Field(default_factory=list)
    escalado: bool | None = None
    acciones: list[str] = Field(default_factory=list)
    sin_acciones: list[str] = Field(default_factory=list)
    media: list[str] = Field(default_factory=list)
    sin_media: list[str] = Field(default_factory=list)
    reintento: bool | None = None
    pasarela_sin: list[str] = Field(default_factory=list)
    omitido: str | None = None
    reglas: list[Regla] = Field(default_factory=list)
    # Sobre el prompt de sistema del turno (regex): lo que la configuración DEBE poner o no.
    prompt_obligatorio: list[str] = Field(default_factory=list)
    prompt_prohibido: list[str] = Field(default_factory=list)
    # La configuración se entendió completa: la respuesta no trae `warnings`.
    sin_avisos: bool = False


class FallaConocida(Estricto):
    modos: list[Modo] = Field(default_factory=lambda: ["guion", "puente", "gemini"])
    claves: list[str] = Field(default_factory=list)  # vacío = cualquier chequeo
    nota: str


class Turno(Estricto):
    cliente: str = ""
    medios: list[str] = Field(default_factory=list)
    inmobiliaria: str | None = None
    nota: str = ""
    antes: list[Evento] = Field(default_factory=list)
    guion: list[Paso] = Field(default_factory=list)
    espera: Espera = Field(default_factory=Espera)
    falla_conocida: FallaConocida | None = None

    @model_validator(mode="after")
    def _entrada(self) -> Turno:
        if not self.cliente.strip() and not self.medios:
            raise ValueError("el turno necesita `cliente` o `medios`")
        return self


class Final(Estricto):
    citas_activas: int | None = None
    citas_creadas: int | None = None
    cancelaciones: int | None = None
    escalaciones: int | None = None
    notificaciones: int | None = None
    sugerencias_cierre: int | None = None
    reprogramaciones: int | None = None
    confirmaciones: int | None = None
    declinadas: int | None = None
    # pausas que el asistente pidió (`pausar_conversacion`).
    pausas: int | None = None


class Escenario(Estricto):
    id: str
    titulo: str
    descripcion: str = ""
    origen: str = ""
    etiquetas: list[str] = Field(default_factory=list)
    ahora: dt.datetime
    inmobiliarias: list[Inmobiliaria] = Field(min_length=1)
    cliente: Cliente = Field(default_factory=Cliente)
    conversaciones: list[Conversacion] = Field(default_factory=list)
    turnos: list[Turno] = Field(min_length=1)
    final: Final | None = None
    falla_conocida: FallaConocida | None = None

    @model_validator(mode="after")
    def _referencias(self) -> Escenario:
        tenants = [i.clave for i in self.inmobiliarias]
        if len(set(tenants)) != len(tenants):
            raise ValueError("claves de inmobiliaria repetidas")
        props = [p.clave for i in self.inmobiliarias for p in i.propiedades]
        if len(set(props)) != len(props):
            raise ValueError("claves de propiedad repetidas (deben ser únicas en el escenario)")
        for conv in self.conversaciones:
            if conv.inmobiliaria not in tenants:
                raise ValueError(f"conversación con inmobiliaria desconocida: {conv.inmobiliaria}")
            for ref in [c.propiedad for c in conv.citas if c.propiedad] + conv.mostradas:
                if ref not in props:
                    raise ValueError(f"propiedad desconocida: {ref}")
        for n, turno in enumerate(self.turnos, 1):
            if turno.inmobiliaria and turno.inmobiliaria not in tenants:
                raise ValueError(f"turno {n}: inmobiliaria desconocida {turno.inmobiliaria}")
            for ev in turno.antes:
                if ev.propiedad and ev.propiedad not in props:
                    raise ValueError(f"turno {n}: evento con propiedad desconocida {ev.propiedad}")
            for ref in turno.espera.media + turno.espera.sin_media:
                if ref not in props:
                    raise ValueError(f"turno {n}: media de propiedad desconocida {ref}")
        return self
