"""Rutas del servicio `stt` con un motor simulado (sin modelo)."""

import asyncio
import base64
import logging
import threading
import time

import pytest
from fastapi.testclient import TestClient

from stt.confidence import Marked
from stt.config import Settings
from stt.engine import (
    AudioError,
    Engine,
    ModelUnavailable,
    Transcript,
    TranscriptionTimeout,
    initial_prompt,
)
from stt.main import Gate, create_app

TOKEN = "token-interno-de-prueba-123"  # noqa: S105
AUTH = {"X-Internal-Token": TOKEN}
AUDIO = base64.b64encode(b"OggS-audio-de-prueba").decode()


def settings(**kw) -> Settings:
    return Settings(ai_internal_token=TOKEN, **kw)


class FakeEngine(Engine):
    def __init__(self, cfg: Settings, *, text="Quiero ver el apartamento [¿mañana?]", error=None):
        super().__init__(cfg)
        self.text, self.fail, self.calls = text, error, []

    @property
    def ready(self) -> bool:
        return True

    def transcribe(self, audio: bytes, vocabulary: list[str]) -> Transcript:
        self.calls.append((audio, vocabulary))
        if self.fail:
            raise self.fail
        return Transcript(
            marked=Marked(text=self.text, words=5, doubtful_words=1, markers=1, duration=4.2),
            language_probability=0.99,
            decode_ms=12,
            transcribe_ms=800,
        )


def client(engine: Engine) -> TestClient:
    return TestClient(create_app(engine, preload=False), raise_server_exceptions=False)


def test_transcribe_devuelve_el_texto_marcado_y_cifras(caplog) -> None:
    eng = FakeEngine(settings())
    with caplog.at_level(logging.INFO):
        r = client(eng).post(
            "/transcribe",
            json={"audio_base64": AUDIO, "vocabulary": ["Medellín", "Laureles"]},
            headers=AUTH,
        )
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["text"] == "Quiero ver el apartamento [¿mañana?]"
    assert data["understood"] is True and data["markers"] == 1 and data["duration_s"] == 4.2
    assert data["model"] == "small"
    assert eng.calls == [(b"OggS-audio-de-prueba", ["Medellín", "Laureles"])]
    # Privacidad: el registro solo lleva cifras, nunca lo dicho.
    assert "apartamento" not in caplog.text and "Laureles" not in caplog.text


def test_sin_token_o_con_otro_401() -> None:
    c = client(FakeEngine(settings()))
    assert c.post("/transcribe", json={"audio_base64": AUDIO}).status_code == 401
    r = c.post("/transcribe", json={"audio_base64": AUDIO}, headers={"X-Internal-Token": "x" * 30})
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHORIZED"


def test_topes_y_errores() -> None:
    c = client(FakeEngine(settings(stt_max_mb=1)))
    grande = base64.b64encode(b"x" * (1024 * 1024 + 1)).decode()
    r = c.post("/transcribe", json={"audio_base64": grande}, headers=AUTH)
    assert r.status_code == 413 and r.json()["error"]["code"] == "AUDIO_TOO_LARGE"
    r = c.post("/transcribe", json={"audio_base64": "no es base64!"}, headers=AUTH)
    assert r.status_code == 422 and r.json()["error"]["code"] == "INVALID_BASE64"
    r = c.post("/transcribe", json={"audio_base64": AUDIO, "vocabulary": ["x"] * 61}, headers=AUTH)
    assert r.status_code == 422 and "x" * 3 not in r.text  # no devuelve lo recibido
    largo = client(FakeEngine(settings(), error=AudioError(413, "AUDIO_TOO_LONG", "largo")))
    assert largo.post("/transcribe", json={"audio_base64": AUDIO}, headers=AUTH).status_code == 413
    sin = client(FakeEngine(settings(), error=ModelUnavailable("LocalEntryNotFoundError")))
    r = sin.post("/transcribe", json={"audio_base64": AUDIO}, headers=AUTH)
    assert r.status_code == 503 and r.json()["error"]["code"] == "MODEL_UNAVAILABLE"
    lento = client(FakeEngine(settings(), error=TranscriptionTimeout()))
    r = lento.post("/transcribe", json={"audio_base64": AUDIO}, headers=AUTH)
    assert r.status_code == 504 and r.json()["error"]["code"] == "TIMEOUT"


def test_health_sin_token_dice_si_el_modelo_esta_listo() -> None:
    r = client(Engine(settings(stt_model="large-v3-turbo"))).get("/health")
    data = r.json()["data"]
    assert r.status_code == 200 and data["model"] == "large-v3-turbo" and data["ready"] is False


async def test_una_a_la_vez_y_cola_corta() -> None:
    gate = Gate(max_queue=1)
    started, release = asyncio.Event(), asyncio.Event()

    async def job():
        async with gate.slot():
            started.set()
            await release.wait()

    first = asyncio.create_task(job())
    await started.wait()
    second = asyncio.create_task(job())  # espera en la cola
    await asyncio.sleep(0)
    assert gate.busy and gate.waiting == 1
    with pytest.raises(Exception) as exc:  # la cola está llena → BUSY
        async with gate.slot():
            pass
    assert getattr(exc.value, "code", "") == "QUEUE_FULL"
    release.set()
    await asyncio.gather(first, second)
    assert not gate.busy and gate.waiting == 0 and gate.active == 0


async def test_dos_a_la_vez_y_la_tercera_espera_la_cuarta_y_quinta_se_rechazan() -> None:
    gate = Gate(max_queue=1, concurrency=2)
    release = asyncio.Event()
    started = 0

    async def job():
        nonlocal started
        async with gate.slot():
            started += 1
            await release.wait()

    jobs = [asyncio.create_task(job()) for _ in range(3)]
    await asyncio.sleep(0.01)
    assert started == 2 and gate.active == 2 and gate.waiting == 1 and gate.busy
    with pytest.raises(Exception) as exc:  # puestos y cola llenos → rechazo inmediato
        async with gate.slot():
            pass
    assert getattr(exc.value, "code", "") == "QUEUE_FULL"
    release.set()
    await asyncio.gather(*jobs)
    assert started == 3 and gate.active == 0 and gate.waiting == 0


def test_cola_llena_responde_503_rapido_y_explicito() -> None:
    eng = FakeEngine(settings())
    app = create_app(eng, preload=False)
    app.state.gate.active = app.state.gate.concurrency  # todos los puestos ocupados
    app.state.gate.waiting = app.state.gate.max_queue  # y la cola llena
    c = TestClient(app, raise_server_exceptions=False)
    r = c.post("/transcribe", json={"audio_base64": AUDIO}, headers=AUTH)
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "QUEUE_FULL" and "cola" in r.json()["error"]["message"]
    assert eng.calls == []  # ni siquiera se intentó transcribir


def test_los_hilos_se_reparten_sin_pasar_del_total() -> None:
    assert settings().stt_concurrency == 2 and settings().threads_per_job == 1  # 2 hilos / 2
    assert settings(stt_concurrency=1).threads_per_job == 2
    assert settings(stt_threads=4, stt_concurrency=2).threads_per_job == 2
    assert settings(stt_threads=1, stt_concurrency=2).threads_per_job == 1  # nunca 0


def test_vocabulario_del_negocio_y_de_los_datos_sin_repetir() -> None:
    p = initial_prompt(["Medellín", "medellín", "  Laureles ", "", "Envigado"])
    assert "arriendo" in p and "cédula" in p and "parqueadero" in p and "estrato" in p
    assert p.count("Medellín") == 1 and "Laureles, Envigado" in p
    assert "Medellín" not in initial_prompt([])  # nada fijo de una ciudad
    assert len(initial_prompt([f"Barrio número {i}" for i in range(60)])) <= 600


def test_el_modelo_se_carga_una_sola_vez(monkeypatch) -> None:
    cargas = []

    class Modelo:
        def __init__(self, *a, **kw):
            cargas.append(kw)

    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", Modelo)
    eng = Engine(settings(stt_threads=2))
    hilos = [threading.Thread(target=eng.load) for _ in range(4)]
    for h in hilos:
        h.start()
    for h in hilos:
        h.join()
    assert len(cargas) == 1 and eng.ready
    assert cargas[0]["compute_type"] == "int8" and cargas[0]["cpu_threads"] == 1
    assert cargas[0]["num_workers"] == 2  # 2 transcripciones a la vez × 1 hilo = 2 núcleos
    assert cargas[0]["local_files_only"] is True and cargas[0]["device"] == "cpu"


def test_calienta_el_modelo_antes_de_estar_listo_y_health_lo_refleja(monkeypatch) -> None:
    pasos: list[str] = []

    class Modelo:
        def __init__(self, *a, **kw):
            pasos.append("carga")

        def transcribe(self, samples, **kw):
            pasos.append("calienta-vad" if kw["vad_filter"] else "calienta")
            assert kw["language"] == "es"
            assert len(samples) > 0
            return iter(()), None

    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", Modelo)
    eng = Engine(settings())
    assert eng.ready is False
    with TestClient(create_app(eng)) as c:  # el arranque carga y calienta en segundo plano
        for _ in range(100):
            data = c.get("/health").json()["data"]
            if data["ready"]:
                break
            time.sleep(0.02)
    assert data["ready"] is True and data["concurrency"] == 2 and data["warmup_ms"] is not None
    assert pasos[0] == "carga" and pasos.count("calienta") == 2  # una por puesto de trabajo
    # 2026-12-06: también el filtro de voz (las notas reales lo usan; antes la primera lo cargaba).
    assert pasos.count("calienta-vad") == 2


def test_si_el_calentamiento_falla_el_servicio_igual_queda_listo(monkeypatch) -> None:
    class Modelo:
        def __init__(self, *a, **kw): ...

        def transcribe(self, *a, **kw):
            raise RuntimeError("sin memoria")

    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", Modelo)
    eng = Engine(settings())
    eng.load()
    assert eng.ready


async def test_mantiene_caliente_solo_si_esta_libre_y_lleva_tiempo_sin_uso(monkeypatch) -> None:
    from stt.main import Gate, keep_warm_once

    vad: list[bool] = []

    class Modelo:
        def __init__(self, *a, **kw): ...

        def transcribe(self, samples, **kw):
            vad.append(kw["vad_filter"])
            return iter(()), None

    import faster_whisper

    monkeypatch.setattr(faster_whisper, "WhisperModel", Modelo)
    eng = Engine(settings())
    eng.load()
    vad.clear()
    gate = Gate(max_queue=2, concurrency=1)
    # Recién usado: no hace nada.
    assert await keep_warm_once(eng, gate, 10) is False and vad == []
    # 11 minutos sin uso y libre: una pasada con el filtro de voz, y queda como recién usado.
    eng.last_used -= 11 * 60
    assert await keep_warm_once(eng, gate, 10) is True and vad == [True]
    assert eng.idle_minutes() < 1
    # Sin uso pero ocupado con una nota real: no se mete (nunca la hace esperar).
    eng.last_used -= 11 * 60
    gate.active = 1
    assert await keep_warm_once(eng, gate, 10) is False and vad == [True]
