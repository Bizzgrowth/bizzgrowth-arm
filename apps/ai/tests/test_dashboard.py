"""Chat del dashboard: /dashboard/sql y /dashboard/answer (token, 503, modo simulado, parseo)."""

from typing import Any

import pytest
from conftest import TOKEN, make_settings
from fastapi.testclient import TestClient

from app.config import get_settings
from app.deps import get_dashboard
from app.main import app
from dashboard.fake import FakeDashboard
from dashboard.service import DashboardService, clean_sql, parse_sql_response

AUTH = {"X-Internal-Token": TOKEN}
SCHEMA = "-- leads: id uuid, status text, created_at timestamptz"
SQL_BODY = {
    "question": "¿Cuántos leads tengo por estado?",
    "schema": SCHEMA,
    "timezone": "America/Bogota",
    "now": "2026-11-07T10:00:00-05:00",
    "tenant_name": "Andina",
}
ANSWER_BODY = {
    "question": "¿Cuántos leads hay?",
    "sql": "SELECT count(*) AS total FROM leads",
    "columns": ["total"],
    "rows": [{"total": 7}],
    "row_count": 1,
    "timezone": "America/Bogota",
}


@pytest.fixture
def client():
    app.dependency_overrides.clear()
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


def use(**kw: Any):
    settings = make_settings(**kw)
    app.dependency_overrides[get_settings] = lambda: settings
    return settings


class StubDashboard(DashboardService):
    """Servicio real con la llamada al modelo sustituida (registra prompts)."""

    def __init__(self, *outputs: str | Exception) -> None:
        self.outputs = list(outputs)
        self.calls: list[dict[str, Any]] = []

    async def _generate(self, system: str, user: str, **config: Any) -> str:
        self.calls.append({"system": system, "user": user, "config": config})
        out = self.outputs.pop(0)
        if isinstance(out, Exception):
            raise out
        return out


# ----------------------------------------------------------------- auth / 503


@pytest.mark.parametrize("path", ["/dashboard/sql", "/dashboard/answer"])
def test_exigen_token_interno(client, path):
    use()
    assert client.post(path, json={}).status_code == 401
    assert client.post(path, json={}, headers={"X-Internal-Token": "mal"}).status_code == 401


def test_sin_ia_configurada_503(client):
    use(google_api_key=None)
    for path, body in [("/dashboard/sql", SQL_BODY), ("/dashboard/answer", ANSWER_BODY)]:
        res = client.post(path, json=body, headers=AUTH)
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "AI_NOT_CONFIGURED"


def test_validacion_422(client):
    use()
    res = client.post("/dashboard/sql", json={"question": ""}, headers=AUTH)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
    too_many = {**ANSWER_BODY, "rows": [{"n": i} for i in range(101)]}
    assert client.post("/dashboard/answer", json=too_many, headers=AUTH).status_code == 422


# ------------------------------------------------------------- modo simulado


def test_modo_simulado_es_determinista(client):
    use(google_api_key=None, ai_fake_mode=True)
    res = client.post("/dashboard/sql", json=SQL_BODY, headers=AUTH)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["sql"].startswith("SELECT status AS estado") and "FROM leads" in data["sql"]
    assert res.json() == client.post("/dashboard/sql", json=SQL_BODY, headers=AUTH).json()

    citas = client.post(
        "/dashboard/sql", json={**SQL_BODY, "question": "Citas de la próxima semana"}, headers=AUTH
    ).json()["data"]
    assert "FROM appointments" in citas["sql"]

    none = client.post(
        "/dashboard/sql", json={**SQL_BODY, "question": "¿Qué clima hace?"}, headers=AUTH
    ).json()["data"]
    assert none["sql"] is None and "propiedades" in none["explanation"]

    ans = client.post("/dashboard/answer", json=ANSWER_BODY, headers=AUTH).json()["data"]
    assert ans == {"answer": "El resultado es 7."}
    empty = client.post(
        "/dashboard/answer", json={**ANSWER_BODY, "rows": [], "row_count": 0}, headers=AUTH
    ).json()["data"]
    assert empty["answer"] == "No encontré resultados para tu pregunta."


async def test_fake_resume_varias_filas():
    text = await FakeDashboard().answer(
        "q", "SELECT", ["estado", "total"], [{"estado": "new", "total": 3}], 2, "America/Bogota"
    )
    assert text == "Encontré 2 resultados. El primero: estado: new, total: 3."


# ------------------------------------------------------- servicio real (stub)


def test_sql_con_modelo_recibe_esquema_zona_y_devuelve_json(client):
    use()
    stub = StubDashboard(
        '{"sql": "SELECT status, count(*) FROM leads GROUP BY status;", '
        '"explanation": "Leads por estado"}'
    )
    app.dependency_overrides[get_dashboard] = lambda: stub
    res = client.post("/dashboard/sql", json=SQL_BODY, headers=AUTH)
    assert res.status_code == 200
    assert res.json()["data"] == {
        "sql": "SELECT status, count(*) FROM leads GROUP BY status",
        "explanation": "Leads por estado",
    }
    call = stub.calls[0]
    assert SCHEMA in call["system"]
    assert "America/Bogota" in call["system"] and "2026-11-07T10:00:00-05:00" in call["system"]
    assert "NO filtres por tenant_id" in call["system"] and "Andina" in call["system"]
    assert call["user"] == SQL_BODY["question"]
    assert call["config"]["response_mime_type"] == "application/json"


def test_answer_con_modelo_y_error_del_proveedor_502(client):
    use()
    stub = StubDashboard("  Tienes 7 leads.  ", RuntimeError("cuota"))
    app.dependency_overrides[get_dashboard] = lambda: stub
    res = client.post("/dashboard/answer", json=ANSWER_BODY, headers=AUTH)
    assert res.json()["data"] == {"answer": "Tienes 7 leads."}
    assert '[{"total": 7}]' in stub.calls[0]["user"]
    fail = client.post("/dashboard/answer", json=ANSWER_BODY, headers=AUTH)
    assert fail.status_code == 502 and fail.json()["error"]["code"] == "AI_UPSTREAM_ERROR"


# ----------------------------------------------------------------- parseo


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ('{"sql": "SELECT 1 FROM leads", "explanation": "x"}', "SELECT 1 FROM leads"),
        (
            '```json\n{"sql": "select * from leads;;", "explanation": ""}\n```',
            "select * from leads",
        ),
        ("```sql\nSELECT count(*) FROM leads\n```", "SELECT count(*) FROM leads"),
        ("Claro: SELECT count(*) FROM leads", "SELECT count(*) FROM leads"),
        ('{"sql": null, "explanation": "No aplica"}', None),
        ('{"sql": "DELETE FROM leads", "explanation": ""}', None),
        ("NO_QUERY", None),
        ("", None),
    ],
)
def test_parse_sql_response(raw, expected):
    assert parse_sql_response(raw).sql == expected


def test_clean_sql_recorta_y_descarta():
    assert clean_sql("  WITH a AS (SELECT 1) SELECT * FROM a ; ") == (
        "WITH a AS (SELECT 1) SELECT * FROM a"
    )
    assert clean_sql("NULL") is None
    assert clean_sql("UPDATE leads SET x = 1") is None
    assert len(clean_sql("SELECT " + "x" * 6000) or "") == 5000


# ------------------------------------------------ cadena del panel


def test_con_la_cadena_del_panel_responde_sin_claves_de_entorno(client):
    """Asistente de datos de la plataforma: usa la cadena del panel (aquí DeepSeek), no Gemini."""
    import httpx
    import respx

    from agent.providers.openai_compat import DEEPSEEK_BASE_URL

    use(google_api_key=None)
    chain = {"chain": [{"provider": "deepseek", "model": "deepseek-flash", "api_key": "sk-x"}]}
    with respx.mock(assert_all_called=True) as mock:
        route = mock.post(f"{DEEPSEEK_BASE_URL}/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": '{"sql": "SELECT count(*) FROM leads", "explanation": "ok"}'
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 10, "completion_tokens": 5},
                },
            )
        )
        res = client.post("/dashboard/sql", json={**SQL_BODY, "llm": chain}, headers=AUTH)
    assert res.status_code == 200, res.text
    assert res.json()["data"]["sql"].lower().startswith("select count(*) from leads")
    assert route.called
