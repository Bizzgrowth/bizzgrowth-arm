from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_ok() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True
    assert body["data"]["service"] == "ai"


def test_ruta_interna_exige_token() -> None:
    assert client.get("/internal/ping").status_code == 401
    assert client.get("/internal/ping", headers={"X-Internal-Token": "mal"}).status_code == 401
    ok = client.get("/internal/ping", headers={"X-Internal-Token": "token-de-prueba-0123456789"})
    assert ok.status_code == 200
