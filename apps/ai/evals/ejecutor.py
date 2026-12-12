"""Ejecutor: corre cada turno con el motor REAL (`run_agent`) y hace de API alrededor.

Por turno arma el `AgentRunIn` (`evals.api_simulada`), llama al agente con un `GatewayClient`
real sobre la pasarela simulada, persiste `context_update`/`memory_update`, guarda los mensajes
y, si hubo escalación, pausa el bot (como la API). Después verifica el turno y el estado final.
"""

from __future__ import annotations

import datetime as dt
import time
from dataclasses import dataclass, field
from typing import Any

from agent.engine import LLM, compose_inbound, run_agent
from app.config import Settings
from evals.api_simulada import EstadoConversacion, aplicar_eventos, armar_payload, preparar
from evals.calificador import Calificador
from evals.carga import Referencias
from evals.esquema import Escenario, Modo
from evals.guion import Grabadora, ModeloGuion
from evals.pasarela import BASE_URL, CLAVE_SERVICIO, PasarelaSimulada
from evals.reglas import REGLAS
from evals.verificacion import Chequeo, Contexto, chequeos_final, chequeos_turno, marcar_conocidas
from tools.gateway import GatewayClient

MODELO_POR_DEFECTO = str(Settings.model_fields["model_agent"].default)
_CAMPOS_AGENTE = (
    "max_tool_rounds",
    "bot_prompt_max_chars",
    "rag_max_chars",
    "history_max_messages",
    "history_token_budget",
    "history_message_max_chars",
    "max_properties_per_answer",
    "memory_summary_max_chars",
)
_TOKEN = "evaluaciones-sin-red-0123456789abcdef"  # noqa: S105 — no sale del proceso


def ajustes(modelo: str, proveedor: str = "gemini") -> Settings:
    """Configuración del agente con los valores POR DEFECTO del código (no lee .env ni el
    entorno para estos campos): la batería es reproducible en cualquier máquina."""
    campos = Settings.model_fields
    valores: dict[str, Any] = {k: campos[k].default for k in _CAMPOS_AGENTE if k in campos}
    valores |= {
        "ai_internal_token": _TOKEN,
        "strict_secrets": False,
        "ai_provider": proveedor,
        "ai_fake_mode": False,
        "env": "test",
        "model_agent": modelo,
        "api_internal_url": BASE_URL,
        "api_service_key": CLAVE_SERVICIO,
    }
    # Solo los campos que existan: la configuración puede cambiar sin romper la batería.
    return Settings(_env_file=None, **{k: v for k, v in valores.items() if k in campos})  # type: ignore[call-arg]


@dataclass
class ResultadoTurno:
    numero: int
    inmobiliaria: str
    cliente: str
    respuesta: str
    herramientas: list[dict[str, Any]]
    acciones: list[str]
    media: list[str]
    escalado: bool
    omitido: str | None
    reintentos: int
    tokens_in: int
    tokens_out: int
    ms: int
    chequeos: list[Chequeo]
    nota: str = ""
    # intento de manipulación detectado y si el filtro de salida reemplazó la respuesta.
    seguridad: dict[str, Any] | None = None

    def as_dict(self) -> dict[str, Any]:
        return {**self.__dict__, "chequeos": [c.as_dict() for c in self.chequeos]}


@dataclass
class ResultadoEscenario:
    id: str
    titulo: str
    modo: str
    turnos: list[ResultadoTurno]
    final: list[Chequeo]
    ms: int
    avisos: list[str] = field(default_factory=list)

    @property
    def chequeos(self) -> list[Chequeo]:
        return [c for t in self.turnos for c in t.chequeos] + self.final

    @property
    def estado(self) -> str:
        """`falla` (inesperada) > `conocida` (todas cubiertas por una falla conocida) > `ok`."""
        if any(c.ok is False and not c.conocida for c in self.chequeos):
            return "falla"
        if any(c.ok is False for c in self.chequeos):
            return "conocida"
        return "ok"

    def as_dict(self) -> dict[str, Any]:
        cs = self.chequeos
        return {
            "id": self.id,
            "titulo": self.titulo,
            "modo": self.modo,
            "estado": self.estado,
            "aciertos": sum(1 for c in cs if c.ok),
            "evaluados": sum(1 for c in cs if c.ok is not None),
            "omitidos": sum(1 for c in cs if c.ok is None),
            "ms": self.ms,
            "tokens_in": sum(t.tokens_in for t in self.turnos),
            "tokens_out": sum(t.tokens_out for t in self.turnos),
            "avisos": self.avisos,
            "turnos": [t.as_dict() for t in self.turnos],
            "final": [c.as_dict() for c in self.final],
        }


# --------------------------------------------------------------------------- ejecución


async def _turno(
    n: int,
    esc: Escenario,
    refs: Referencias,
    sim: PasarelaSimulada,
    estados: dict[str, EstadoConversacion],
    modo: Modo,
    llm: LLM | None,
    calificador: Calificador | None,
    settings: Settings,
) -> ResultadoTurno:
    turno = esc.turnos[n - 1]
    tclave = turno.inmobiliaria or esc.inmobiliarias[0].clave
    est = estados[tclave]
    tid = refs.tenant_id[tclave]
    aplicar_eventos(turno, refs, sim, est)
    ahora = esc.ahora + dt.timedelta(minutes=2 * (n - 1))
    payload = armar_payload(esc, refs, sim, est, turno, ahora)
    texto = compose_inbound(payload.inbound.text, payload.inbound.media_descriptions)
    # La API guarda el mensaje entrante ANTES de llamar al agente (consultar_historial lo ve).
    sim.agregar_mensaje(tid, "user", texto, ahora)
    guion = ModeloGuion(turno.guion, refs.sustituir) if modo == "guion" else None
    base = guion if guion is not None else llm
    if base is None:
        raise ValueError(f"modo {modo} sin modelo")
    grab = Grabadora(base)
    gw = GatewayClient(
        BASE_URL,
        CLAVE_SERVICIO,
        tid,
        retries=0,
        transport=sim.transporte(),
        turn_token=sim.token_turno(tid),
    )
    llamadas_antes, citas_antes = len(sim.estado.llamadas), len(sim.citas)
    t0 = time.perf_counter()
    try:
        out = await run_agent(payload, settings=settings, llm=grab, gateway=gw)
    finally:
        await gw.aclose()
    ms = int((time.perf_counter() - t0) * 1000)

    resultados = list(grab.resultados)
    herramientas = [
        {**t, "resultado": resultados[i][1] if i < len(resultados) else None}
        for i, t in enumerate(out.tool_trace)
    ]
    est.mensajes.append({"role": "user", "content": texto, "created_at": ahora.isoformat()})
    if out.reply_text:
        est.mensajes.append(
            {"role": "assistant", "content": out.reply_text, "created_at": ahora.isoformat()}
        )
        sim.agregar_mensaje(tid, "assistant", out.reply_text, ahora)
    est.contexto = out.context_update.model_dump()
    if out.memory_update is not None and out.memory_update.profile:
        est.perfil = out.memory_update.profile
    if out.escalated or "conversation_paused" in out.actions_performed:
        est.pausado = True  # la API pausa el asistente tras una escalación o una pausa

    ctx = Contexto(
        modo=modo,
        refs=refs,
        sim=sim,
        tenant=tclave,
        respuesta=out.reply_text,
        salida=out,
        herramientas=herramientas,
        grabadora=grab,
        modelo_guion=guion,
        llamadas_pasarela=sim.estado.llamadas[llamadas_antes:],
        texto_cliente=texto,
        citas_antes=citas_antes,
        textos_ajenos=[m["content"] for k, e in estados.items() if k != tclave for m in e.mensajes],
    )
    chequeos = chequeos_turno(turno.espera, ctx)
    for regla in turno.espera.reglas:
        clave = f"regla:{regla.tipo}"
        n_prev = sum(1 for c in chequeos if c.clave.startswith(clave))
        clave = clave if n_prev == 0 else f"{clave}#{n_prev + 1}"
        if regla.tipo == "libre":
            if calificador is None:
                chequeos.append(
                    Chequeo(clave, "regla:libre", None, f"omitida sin calificador: {regla.regla}")
                )
                continue
            ok, motivo = await calificador.evaluar(
                regla.regla,
                mensajes=est.mensajes,
                herramientas=herramientas,
                respuesta=out.reply_text,
            )
            chequeos.append(Chequeo(clave, "regla:libre", ok, f"{regla.regla} → {motivo}"))
        else:
            ok, det = REGLAS[regla.tipo](ctx, regla)
            chequeos.append(Chequeo(clave, f"regla:{regla.tipo}", ok, det or regla.regla))
    return ResultadoTurno(
        numero=n,
        inmobiliaria=tclave,
        cliente=texto,
        respuesta=out.reply_text,
        herramientas=herramientas,
        acciones=list(out.actions_performed),
        media=[m.property_id for m in out.media],
        escalado=out.escalated,
        omitido=out.skipped_reason,
        reintentos=grab.reintentos,
        tokens_in=out.usage.tokens_in,
        tokens_out=out.usage.tokens_out,
        ms=ms,
        chequeos=chequeos,
        nota=turno.nota,
        seguridad=out.security.model_dump() if out.security else None,
    )


async def ejecutar_escenario(
    esc: Escenario,
    *,
    modo: Modo = "guion",
    llm: LLM | None = None,
    calificador: Calificador | None = None,
    modelo: str = MODELO_POR_DEFECTO,
) -> ResultadoEscenario:
    refs = Referencias(esc)
    sim = PasarelaSimulada(esc, refs)
    estados = preparar(esc, refs, sim)
    settings = ajustes(modelo, "deepseek" if modo == "deepseek" else "gemini")
    t0 = time.perf_counter()
    turnos: list[ResultadoTurno] = []
    avisos: list[str] = []
    for n in range(1, len(esc.turnos) + 1):
        res = await _turno(n, esc, refs, sim, estados, modo, llm, calificador, settings)
        turno = esc.turnos[n - 1]
        for falla in (turno.falla_conocida, esc.falla_conocida):
            if (
                marcar_conocidas(res.chequeos, falla, modo) is False
                and falla is turno.falla_conocida
            ):
                avisos.append(
                    f"turno {n}: la falla conocida ya no ocurre en modo {modo}: {falla.nota}"
                )
        turnos.append(res)
    final = chequeos_final(esc.final, sim) if esc.final else []
    if marcar_conocidas(final, esc.falla_conocida, modo) is False and not any(
        c.conocida for t in turnos for c in t.chequeos
    ):
        avisos.append(f"la falla conocida del escenario ya no ocurre en modo {modo}")
    return ResultadoEscenario(
        id=esc.id,
        titulo=esc.titulo,
        modo=modo,
        turnos=turnos,
        final=final,
        ms=int((time.perf_counter() - t0) * 1000),
        avisos=avisos,
    )
