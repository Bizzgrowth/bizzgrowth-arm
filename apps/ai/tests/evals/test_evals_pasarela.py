"""Contrato de la pasarela simulada, usada con el GatewayClient REAL (docs/api/ai-service.md §B)."""

import datetime as dt

import pytest

from evals.carga import Referencias
from evals.esquema import Escenario
from evals.pasarela import BASE_URL, CLAVE_SERVICIO, PasarelaSimulada
from evals.pasarela_base import CitaSim
from tools.gateway import GatewayClient

AHORA = "2026-11-24T10:00:00-05:00"


def escenario() -> Escenario:
    return Escenario.model_validate(
        {
            "id": "prueba-pasarela",
            "titulo": "prueba",
            "ahora": AHORA,
            "inmobiliarias": [
                {
                    "clave": "a",
                    "nombre": "A",
                    "propiedades": [
                        {
                            "clave": "aprox",
                            "titulo": "Apto aproximado",
                            "codigo": "A-1",
                            "precio": 500_000_000,
                            "zona": "Chapinero",
                            "direccion": "Calle 1 # 2-3",
                            "propietario": {
                                "nombre": "Dueña",
                                "telefono": "+573000000001",
                                "requiere_aprobacion": True,
                                "franjas": [{"dia": 6, "inicio": "09:00", "fin": "12:00"}],
                            },
                            "precio_minimo": 450_000_000,
                        },
                        {
                            "clave": "exacta",
                            "titulo": "Apto exacto",
                            "codigo": "A-2",
                            "precio": 300_000_000,
                            "zona": "Cedritos",
                            "direccion": "Calle 9 # 8-7",
                            "ubicacion": "exact",
                        },
                        {
                            "clave": "vendida",
                            "titulo": "Vendida",
                            "codigo": "A-3",
                            "precio": 1,
                            "estado": "sold",
                        },
                        {
                            "clave": "pendiente",
                            "titulo": "Pendiente",
                            "codigo": "A-4",
                            "precio": 1,
                            "moderacion": "pending",
                        },
                        {
                            "clave": "renta",
                            "titulo": "Renta",
                            "codigo": "A-5",
                            "operacion": "rent",
                            "canon": 2_000_000,
                        },
                    ],
                },
                {
                    "clave": "b",
                    "nombre": "B",
                    "propiedades": [
                        {"clave": "ajena", "titulo": "Ajena", "codigo": "B-1", "precio": 1}
                    ],
                },
            ],
            "turnos": [{"cliente": "hola"}],
        }
    )


@pytest.fixture
async def mundo():
    esc = escenario()
    refs = Referencias(esc)
    sim = PasarelaSimulada(esc, refs)
    clientes: list[GatewayClient] = []

    def cliente(
        tenant: str = "a", *, turno: bool = True, clave: str = CLAVE_SERVICIO
    ) -> GatewayClient:
        tid = refs.tenant_id[tenant]
        gw = GatewayClient(
            BASE_URL,
            clave,
            tid,
            retries=0,
            transport=sim.transporte(),
            turn_token=sim.token_turno(tid) if turno else None,
        )
        clientes.append(gw)
        return gw

    yield refs, sim, cliente
    for gw in clientes:
        await gw.aclose()


def codigos(resp) -> set[str]:
    return {p["property_code"] for p in resp["data"]["properties"]}


async def test_busqueda_solo_activas_aprobadas_y_del_tenant(mundo):
    refs, _, cliente = mundo
    tid = refs.tenant_id["a"]
    resp = await cliente().search_properties(tid, {}, 10)
    assert codigos(resp) == {"A-1", "A-2", "A-5"}
    renta = await cliente().search_properties(
        tid, {"operation_type": "rent", "price_max": 2_500_000}, 10
    )
    assert codigos(renta) == {"A-5"}
    zona = await cliente().search_properties(tid, {"zone": "chapinero"}, 10)
    assert codigos(zona) == {"A-1"}


async def test_tenant_del_cuerpo_distinto_del_encabezado_es_403(mundo):
    refs, _, cliente = mundo
    resp = await cliente("a").search_properties(refs.tenant_id["b"], {}, 5)
    assert resp["status_code"] == 403 and not resp["success"]
    malo = await cliente(clave="otra").search_properties(refs.tenant_id["a"], {}, 5)
    assert malo["status_code"] == 401


async def test_direccion_aproximada_oculta_hasta_visita_confirmada(mundo):
    refs, sim, cliente = mundo
    tid, pid = refs.tenant_id["a"], refs.pid("aprox")
    props = {
        p["property_code"]: p
        for p in (await cliente().search_properties(tid, {}, 10))["data"]["properties"]
    }
    assert props["A-1"]["address"] is None and props["A-1"]["location_label"] == "Chapinero, Bogotá"
    assert props["A-2"]["address"] == "Calle 9 # 8-7"
    sim.agregar_cita(
        CitaSim("c1", tid, refs.lead_id("a"), pid, "2026-11-28T10:00:00-05:00", "scheduled")
    )
    assert sim.confirmar_cita(pid)
    props = {
        p["property_code"]: p
        for p in (await cliente().search_properties(tid, {}, 10))["data"]["properties"]
    }
    assert props["A-1"]["address"] == "Calle 1 # 2-3"
    # Sin credencial de turno nunca se comparte.
    sin_turno = await cliente(turno=False).search_properties(tid, {}, 10)
    assert {p["property_code"]: p for p in sin_turno["data"]["properties"]}["A-1"][
        "address"
    ] is None


async def test_citas_franjas_dedup_pasado_y_no_disponible(mundo):
    refs, sim, cliente = mundo
    tid, lead, pid = refs.tenant_id["a"], refs.lead_id("a"), refs.pid("aprox")
    gw = cliente()
    base = {"tenant_id": tid, "lead_id": lead, "property_id": pid}
    fuera = await gw.create_appointment({**base, "scheduled_at": "2026-12-01T18:00:00-05:00"})
    assert fuera["status_code"] == 409 and fuera["available_slots"][0]["day"] == "Sábado"
    pasado = await gw.create_appointment({**base, "scheduled_at": "2026-11-20T10:00:00-05:00"})
    assert pasado["status_code"] == 400
    ok = await gw.create_appointment({**base, "scheduled_at": "2026-11-28T10:00:00-05:00"})
    assert ok["status_code"] == 201 and ok["data"]["pending_approval"] is True
    dup = await gw.create_appointment({**base, "scheduled_at": "2026-11-28T11:00:00-05:00"})
    assert dup["data"]["deduplicated"] is True and len(sim.citas) == 1
    vendida = await gw.create_appointment(
        {**base, "property_id": refs.pid("vendida"), "scheduled_at": "2026-11-28T10:00:00-05:00"}
    )
    assert vendida["status_code"] == 409 and vendida["error_code"] == "PROPERTY_NOT_AVAILABLE"
    otro_lead = await gw.create_appointment(
        {**base, "lead_id": refs.lead_id("b"), "scheduled_at": "2026-11-28T10:00:00-05:00"}
    )
    assert otro_lead["status_code"] == 404
    cancel = await gw.cancel_appointment(
        {"tenant_id": tid, "appointment_id": ok["data"]["appointment_id"]}
    )
    assert cancel["success"] and sim.citas[0].status == "cancelled"
    otra = await gw.cancel_appointment(
        {"tenant_id": tid, "appointment_id": ok["data"]["appointment_id"]}
    )
    assert otra["deduplicated"] is True and len(sim.cancelaciones) == 1


async def test_disponibilidad_devuelve_franjas_y_datos_internos(mundo):
    refs, sim, cliente = mundo
    tid = refs.tenant_id["a"]
    resp = await cliente().get_owner_availability(tid, refs.pid("aprox"))
    assert resp["data"]["requires_approval"] and resp["data"]["owner_name"] == "Dueña"
    sim.cambiar_estado(refs.pid("aprox"), "sold")
    resp = await cliente().get_owner_availability(tid, refs.pid("aprox"))
    assert resp["status_code"] == 409
    ajena = await cliente().get_owner_availability(tid, refs.pid("ajena"))
    assert ajena["status_code"] == 404


async def test_escalacion_deduplica_por_lead_y_motivo(mundo):
    refs, sim, cliente = mundo
    body = {
        "tenant_id": refs.tenant_id["a"],
        "lead_id": refs.lead_id("a"),
        "reason": "user_request",
    }
    primera = await cliente().create_escalation(body)
    segunda = await cliente().create_escalation(body)
    otra = await cliente().create_escalation({**body, "reason": "complaint"})
    assert primera["status_code"] == 201 and segunda["deduplicated"] and otra["status_code"] == 201
    assert len(sim.escalaciones) == 2


async def test_historial_exige_turno_y_solo_trae_lo_del_lead(mundo):
    refs, sim, cliente = mundo
    ahora = dt.datetime.fromisoformat(AHORA)
    sim.agregar_mensaje(refs.tenant_id["a"], "user", "Mi presupuesto es 300 millones", ahora)
    sim.agregar_mensaje(refs.tenant_id["b"], "user", "Mi presupuesto en B es 900 millones", ahora)
    body = {"tenant_id": refs.tenant_id["a"], "query": "presupuesto"}
    sin_turno = await cliente(turno=False).search_history(body)
    assert sin_turno["status_code"] == 403
    resp = await cliente().search_history(body)
    textos = [m["content"] for m in resp["data"]["messages"]]
    assert textos == ["Mi presupuesto es 300 millones"]
    extra = await cliente().search_history({**body, "lead_id": refs.lead_id("b")})
    assert extra["status_code"] == 400


async def test_update_lead_y_sugerencia_de_cierre(mundo):
    refs, sim, cliente = mundo
    tid = refs.tenant_id["a"]
    sin_turno = await cliente(turno=False).update_lead({"tenant_id": tid, "name": "X"})
    assert sin_turno["status_code"] == 403
    resp = await cliente().update_lead({"tenant_id": tid, "close_suggestion": {"status": "won"}})
    assert (
        resp["data"]["close_suggestion"] == "pending_review" and sim.estado.sugerencias_cierre == 1
    )
    ajeno = await cliente().update_lead({"tenant_id": tid, "lead_id": refs.lead_id("b")})
    assert ajeno["status_code"] == 404


# ---------------------------------------------------------- cupos y cambios


async def test_cupos_libres_respetan_franjas_citas_y_anticipacion(mundo):
    refs, sim, cliente = mundo
    tid, pid = refs.tenant_id["a"], refs.pid("aprox")
    gw = cliente()
    libres = await gw.get_free_slots({"tenant_id": tid, "property_id": pid})
    slots = libres["data"]["slots"]
    # Dueña: solo sábados 9–12 (visita de 60 min → 9:00, 10:00 y 11:00 repartidos).
    assert [s["start"][:16] for s in slots[:3]] == [
        "2026-11-28T09:00",
        "2026-11-28T10:00",
        "2026-11-28T11:00",
    ]
    assert slots[0]["label"] == "sábado 28 de noviembre, 9:00 a. m."
    # Sin franjas del propietario: horario del equipo; nada antes de 2 h (hoy 10:00 → 12:00).
    exacta = await gw.get_free_slots({"tenant_id": tid, "property_id": refs.pid("exacta")})
    assert exacta["data"]["slots"][0]["start"].startswith("2026-11-24T12:00")
    # Otro cliente toma las 9:00 → ya no aparece y agendarla da 409 SLOT_TAKEN con alternativas.
    sim.ocupar_cupo(tid, pid, dt.datetime.fromisoformat("2026-11-28T09:00:00-05:00"))
    despues = await gw.get_free_slots({"tenant_id": tid, "property_id": pid})
    assert "2026-11-28T09:00" not in [s["start"][:16] for s in despues["data"]["slots"]]
    tomado = await gw.create_appointment(
        {
            "tenant_id": tid,
            "lead_id": refs.lead_id("a"),
            "property_id": pid,
            "scheduled_at": "2026-11-28T09:00:00-05:00",
        }
    )
    assert tomado["status_code"] == 409 and tomado["error_code"] == "SLOT_TAKEN"
    assert tomado["reason"] == "slot_taken" and tomado["alternatives"]
    vendida = await gw.get_free_slots({"tenant_id": tid, "property_id": refs.pid("vendida")})
    assert vendida["status_code"] == 409


async def test_reprogramar_y_tope(mundo):
    refs, sim, cliente = mundo
    tid, lead, pid = refs.tenant_id["a"], refs.lead_id("a"), refs.pid("exacta")
    gw = cliente()
    creada = await gw.create_appointment(
        {
            "tenant_id": tid,
            "lead_id": lead,
            "property_id": pid,
            "scheduled_at": "2026-11-24T15:00:00-05:00",
        }
    )
    cid = creada["data"]["appointment_id"]
    for n, hora in enumerate(("2026-11-25T10:00:00-05:00", "2026-11-26T10:00:00-05:00"), 1):
        r = await gw.reschedule_appointment({"tenant_id": tid, "scheduled_at": hora})
        assert r["success"] and r["data"]["rescheduled_count"] == n
        assert r["data"]["appointment_id"] == cid
    tope = await gw.reschedule_appointment(
        {"tenant_id": tid, "scheduled_at": "2026-11-27T10:00:00-05:00"}
    )
    assert tope["error_code"] == "RESCHEDULE_LIMIT" and tope["escalated"] is True
    assert len(sim.reprogramaciones) == 2 and len(sim.escalaciones) == 1


async def test_reprogramar_a_un_domingo_no_sirve(mundo):
    refs, _, cliente = mundo
    tid, lead, pid = refs.tenant_id["a"], refs.lead_id("a"), refs.pid("exacta")
    gw = cliente()
    await gw.create_appointment(
        {
            "tenant_id": tid,
            "lead_id": lead,
            "property_id": pid,
            "scheduled_at": "2026-11-25T10:00:00-05:00",
        }
    )
    domingo = await gw.reschedule_appointment(
        {"tenant_id": tid, "scheduled_at": "2026-11-29T10:00:00-05:00"}
    )
    assert domingo["error_code"] == "SLOT_UNAVAILABLE" and domingo["reason"] == "closed_day"
    festivo = await gw.reschedule_appointment(
        {"tenant_id": tid, "scheduled_at": "2026-12-08T10:00:00-05:00"}
    )
    assert festivo["reason"] == "closed_day"  # 8 de diciembre


async def test_confirmar_asistencia_si_y_no(mundo):
    refs, sim, cliente = mundo
    tid, lead, pid = refs.tenant_id["a"], refs.lead_id("a"), refs.pid("exacta")
    gw = cliente()
    for hora in ("2026-11-25T10:00:00-05:00", "2026-11-27T10:00:00-05:00"):
        await gw.create_appointment(
            {"tenant_id": tid, "lead_id": lead, "property_id": pid, "scheduled_at": hora}
        )
    sim.citas[1].client_confirmation = "pending"
    si = await gw.confirm_attendance({"tenant_id": tid, "response": "yes"})
    assert si["data"]["recorded"] == "confirmed"
    assert si["data"]["appointment_id"] == sim.citas[1].id
    no = await gw.confirm_attendance(
        {"tenant_id": tid, "appointment_id": sim.citas[0].id, "response": "no"}
    )
    # por defecto el NO no cancela: la visita sigue agendada (se avisa al asesor).
    assert no["data"]["recorded"] == "declined" and no["data"]["status"] == "scheduled"
    otra_vez = await gw.confirm_attendance(
        {"tenant_id": tid, "appointment_id": sim.citas[0].id, "response": "no"}
    )
    assert otra_vez["data"]["already"] is True
    # Con «Cancelar la visita si responde NO» encendido, se cancela.
    sim.cancelar_con_no = True
    sim.citas[1].client_confirmation = "pending"
    cancelada = await gw.confirm_attendance(
        {"tenant_id": tid, "appointment_id": sim.citas[1].id, "response": "no"}
    )
    assert cancelada["data"]["status"] == "cancelled"
    otra_vez = await gw.confirm_attendance(
        {"tenant_id": tid, "appointment_id": sim.citas[1].id, "response": "no"}
    )
    assert otra_vez["error_code"] == "INVALID_STATE"
    invalida = await gw.confirm_attendance({"tenant_id": tid, "response": "tal vez"})
    assert invalida["status_code"] == 400
    assert sim.confirmaciones == [sim.citas[1].id]
    assert sim.declinadas == [sim.citas[0].id, sim.citas[1].id]
