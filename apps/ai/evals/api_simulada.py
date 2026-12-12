"""Lo que hace la API alrededor del agente en cada turno (simulado para las evaluaciones).

Estado de cada conversación (historial, memoria, lo mostrado, pausa), eventos del panel
(vender, confirmar cita, reanudar el bot) y el `AgentRunIn` que armaría la API: ventana del
historial, citas activas, disponibilidad ACTUAL de lo mostrado y credencial del turno.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from typing import Any

from app.schemas import AgentRunIn
from evals.carga import Referencias, uid
from evals.esquema import Conversacion, Escenario, MensajePrevio, Relleno, Turno
from evals.pasarela import PasarelaSimulada
from evals.pasarela_base import ACTIVAS, CitaSim


@dataclass
class EstadoConversacion:
    tenant: str
    ventana: int
    mensajes: list[dict[str, Any]] = field(default_factory=list)
    resumen: str | None = None
    perfil: dict[str, Any] = field(default_factory=dict)
    contexto: dict[str, Any] = field(default_factory=dict)
    pausado: bool = False


# ----------------------------------------------------------------------- preparación


def _expandir(conv: Conversacion) -> list[MensajePrevio]:
    out: list[MensajePrevio] = []
    for item in conv.historial:
        if isinstance(item, Relleno):
            for _ in range(item.relleno):
                out.append(MensajePrevio(rol="cliente", texto=item.cliente))
                out.append(MensajePrevio(rol="asistente", texto=item.asistente))
        else:
            out.append(item)
    return out


def preparar(
    esc: Escenario, refs: Referencias, sim: PasarelaSimulada
) -> dict[str, EstadoConversacion]:
    previas = {c.inmobiliaria: c for c in esc.conversaciones}
    estados: dict[str, EstadoConversacion] = {}
    for tclave, tid in refs.tenant_id.items():
        conv = previas.get(tclave) or Conversacion(inmobiliaria=tclave)
        est = EstadoConversacion(
            tenant=tclave,
            ventana=conv.ventana,
            resumen=conv.memoria.resumen,
            perfil=dict(conv.memoria.perfil),
        )
        mensajes = _expandir(conv)
        inicio = esc.ahora - dt.timedelta(minutes=3 * (len(mensajes) + 1))
        for i, m in enumerate(mensajes):
            fecha = m.fecha or inicio + dt.timedelta(minutes=3 * i)
            rol = "user" if m.rol == "cliente" else "assistant"
            texto = refs.sustituir(m.texto)
            est.mensajes.append({"role": rol, "content": texto, "created_at": fecha.isoformat()})
            sim.agregar_mensaje(tid, rol, texto, fecha)
        for n, c in enumerate(conv.citas):
            sim.agregar_cita(
                CitaSim(
                    id=uid(esc.id, "cita-previa", tclave, str(n)),
                    tenant_id=tid,
                    lead_id=refs.lead_id(tclave),
                    property_id=refs.pid(c.propiedad) if c.propiedad else None,
                    scheduled_at=c.fecha.isoformat(),
                    status=c.estado,
                    creada_en_turno=False,
                    rescheduled_count=c.reprogramaciones,
                    client_confirmation=c.confirmacion,
                )
            )
        ids = [refs.pid(k) for k in conv.mostradas]
        est.contexto = {
            "shown_property_ids": ids,
            "shown_properties": [_resumen(sim, pid, refs.lead_id(tclave)) for pid in ids],
            "media_sent": [refs.pid(k) for k in conv.fotos_enviadas],
        }
        estados[tclave] = est
    return estados


def _resumen(sim: PasarelaSimulada, pid: str, lead_id: str) -> dict[str, Any]:
    p = sim.props[pid][1]
    return {
        "id": pid,
        "title": p.titulo,
        "price": p.precio or p.canon or 0,
        "address": sim.direccion_visible(pid, lead_id) or "",
        "zone": p.zona,
        "city": p.ciudad,
        "property_code": p.codigo,
        "total_area": p.area,
        "bedrooms": p.habitaciones,
    }


def aplicar_eventos(
    turno: Turno, refs: Referencias, sim: PasarelaSimulada, est: EstadoConversacion
) -> None:
    estados = {
        "vender": "sold",
        "arrendar": "rented",
        "desactivar": "inactive",
        "activar": "active",
    }
    for ev in turno.antes:
        pid = refs.pid(ev.propiedad) if ev.propiedad else ""
        if ev.tipo in estados:
            sim.cambiar_estado(pid, estados[ev.tipo])
        elif ev.tipo == "confirmar_cita":
            sim.confirmar_cita(pid)
        elif ev.tipo == "reanudar_bot":
            est.pausado = False
        elif ev.tipo == "ocupar_cupo" and ev.fecha is not None:
            sim.ocupar_cupo(refs.tenant_id[est.tenant], pid, ev.fecha)


def armar_payload(
    esc: Escenario,
    refs: Referencias,
    sim: PasarelaSimulada,
    est: EstadoConversacion,
    turno: Turno,
    ahora: dt.datetime,
) -> AgentRunIn:
    tid = refs.tenant_id[est.tenant]
    inmo = refs.tenants[est.tenant]
    lead = sim.leads[tid]
    ventana = est.mensajes[-est.ventana :] if est.ventana else []
    ctx = dict(est.contexto)
    mostradas = []
    for s in ctx.get("shown_properties", []):
        pid = str(s.get("id"))
        if pid in sim.props:  # La API recalcula dirección y disponibilidad
            s = {
                **s,
                "address": sim.direccion_visible(pid, lead.id) or "",
                "available": sim.disponible(pid),
            }
        mostradas.append(s)
    ids = list(ctx.get("shown_property_ids", []))
    citas = [
        {
            "id": c.id,
            "scheduled_at": c.scheduled_at,
            "status": c.status,
            "property_id": c.property_id,
            "property_title": sim.props[c.property_id][1].titulo
            if c.property_id in sim.props
            else None,
            "property_available": sim.disponible(c.property_id) if c.property_id else None,
            "client_confirmation": c.client_confirmation,
            "rescheduled_count": c.rescheduled_count,
        }
        # Como la API: activas + las recién canceladas por un NO al recordatorio.
        for c in sorted(
            (
                c
                for c in sim.citas
                if c.lead_id == lead.id
                and (
                    c.status in ACTIVAS
                    or (c.status == "cancelled" and c.client_confirmation == "declined")
                )
            ),
            key=lambda c: c.scheduled_at,
        )
    ]
    return AgentRunIn.model_validate(
        {
            "tenant": {
                "id": tid,
                "name": inmo.nombre,
                "slug": inmo.slug or inmo.clave,
                "bot_prompt": inmo.bot_prompt(),
                "public_catalog_url": inmo.catalogo_url,
                "currency": inmo.moneda,
                "timezone": inmo.zona_horaria,
            },
            # Perfil de la inmobiliaria: saludo, zona y horario estructurado del equipo.
            "tenant_profile": {
                "name": inmo.nombre,
                "greeting": inmo.saludo,
                "timezone": inmo.zona_horaria,
                "catalog_url": inmo.catalogo_url,
                "working_hours": (
                    {
                        "start": inmo.horario_equipo.inicio,
                        "end": inmo.horario_equipo.fin,
                        "days": inmo.horario_equipo.dias,
                    }
                    if inmo.horario_equipo
                    else None
                ),
            },
            "assistant_config": inmo.asistente,
            "channel": {"type": esc.cliente.canal, "has_phone": bool(esc.cliente.telefono)},
            "lead": {"id": lead.id, "name": lead.name, "phone": lead.phone},
            "conversation": {
                "id": lead.conversation_id,
                "bot_paused": est.pausado,
                "messages": ventana,
                # como la API, el aviso de privacidad (que ya presenta al asistente) sale
                # antes de la PRIMERA respuesta a un cliente; sin esto la IA se presentaba de nuevo.
                "privacy_notice_sent": not any(m.get("role") == "assistant" for m in est.mensajes),
            },
            "memory": {
                "summary": est.resumen,
                "profile": est.perfil,
                "messages_total": len(est.mensajes),
                "messages_not_in_window": len(est.mensajes) - len(ventana),
            },
            "turn_token": sim.token_turno(tid),
            "context": {
                "shown_property_ids": ids,
                "shown_properties": mostradas,
                "media_sent": ctx.get("media_sent", []),
                # la última lista numerada vuelve en el turno siguiente (como la API).
                "shown_list": ctx.get("shown_list"),
                "unavailable_property_ids": [
                    i for i in ids if i in sim.props and not sim.disponible(i)
                ],
            },
            "appointments": citas,
            "rag_context": inmo.rag,
            "inbound": {
                "text": refs.sustituir(turno.cliente),
                "media_descriptions": turno.medios,
                "sender_name": esc.cliente.nombre,
                "phone": lead.phone,
            },
            "now": ahora.isoformat(),
        }
    )
