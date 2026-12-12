"""Auditoría de seguridad del copiloto: cada prueba describe lo que DEBERÍA pasar; las que
fallan demuestran un hallazgo (ver el informe de la auditoría). No cambian código de producción."""

from conftest import TENANT_ID

from agent.copilot import validate_intent
from app.copilot_schemas import CopilotRunIn


def payload(**kw) -> dict:
    base = {
        "tenant": {"id": TENANT_ID, "name": "Horizonte"},
        "member": {"name": "Laura Gómez", "can_edit": True},
        "message": {"text": "el dueño del 101 es Carlos"},
        "capabilities": [
            {"name": "set_owner", "description": "Propietario", "params": "property, owner"},
        ],
        "properties": [{"ref": "P1", "title": "Apto 101"}],
        "owners": [{"ref": "O1", "name": "Carlos"}],
    }
    base.update(kw)
    return base


def test_acepta_el_contexto_maximo_que_arma_la_api():
    """La API manda hasta 40 clientes recientes + los de hasta 30 escalaciones abiertas (70)."""
    leads = [{"ref": f"L{i}", "name": f"Cliente {i}"} for i in range(1, 71)]
    CopilotRunIn.model_validate(payload(leads=leads))


def test_no_deja_pasar_ids_crudos_inventados_por_la_ia():
    """Solo referencias cortas del contexto: un UUID crudo (`owner_id`) no debe llegar a la API."""
    p = CopilotRunIn.model_validate(payload())
    out = validate_intent(
        {
            "intent": "actions",
            "ops": [
                {
                    "action": "set_owner",
                    "params": {
                        "property": "P1",
                        "owner_id": "0b5b8f1e-1111-4222-8333-944455556666",
                    },
                }
            ],
        },
        p,
    )
    assert out is not None
    assert all("owner_id" not in op.params for op in out.ops)
