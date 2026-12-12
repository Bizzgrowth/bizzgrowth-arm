"""Servicio `stt`: transcripción propia y gratis de notas de voz en el servidor.

    GET  /health       vivo + si el modelo está cargado (sin token; solo red interna)
    POST /transcribe   {audio_base64, vocabulary[]} → texto con los tramos dudosos marcados

Solo lo llama el servicio de IA (cabecera X-Internal-Token, el mismo token interno que usa la
API con la IA). `STT_CONCURRENCY` transcripciones a la vez y una cola corta: si está llena
responde 503 QUEUE_FULL al instante y la IA sigue con el siguiente proveedor de la cadena. El
modelo se carga y se calienta al arrancar; /health dice `ready` solo cuando terminó. Sin estado:
nada se guarda ni se registra (ni
el audio ni el texto), solo cifras.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import logging
import secrets
from contextlib import asynccontextmanager, suppress
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from stt.config import get_settings
from stt.engine import AudioError, Engine, ModelUnavailable, TranscriptionTimeout

logger = logging.getLogger("stt")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class TranscribeIn(BaseModel):
    audio_base64: str = Field(min_length=1, max_length=140_000_000)
    mime_type: str = Field(default="audio/ogg", max_length=100)
    # Términos de los datos de la inmobiliaria (ciudades y barrios del inventario, nombres).
    vocabulary: list[Annotated[str, Field(max_length=80)]] = Field(
        default_factory=list, max_length=60
    )


class Gate:
    """Hasta `concurrency` transcripciones a la vez + `max_queue` esperando; el resto → 503
    QUEUE_FULL al instante (nunca se deja colgado a quien llama)."""

    def __init__(self, max_queue: int, concurrency: int = 1) -> None:
        self.max_queue = max_queue
        self.concurrency = concurrency
        self.running = asyncio.Semaphore(concurrency)
        self.active = 0
        self.waiting = 0

    @property
    def busy(self) -> bool:
        return self.active >= self.concurrency

    @asynccontextmanager
    async def slot(self):
        if self.busy and self.waiting >= self.max_queue:
            raise ApiError(503, "QUEUE_FULL", "El transcriptor tiene la cola llena")
        self.waiting += 1
        try:
            await self.running.acquire()
        finally:
            self.waiting -= 1
        self.active += 1
        try:
            yield
        finally:
            self.active -= 1
            self.running.release()


def ok(data: dict[str, Any]) -> dict[str, Any]:
    return {"success": True, "data": data}


def _fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"success": False, "error": {"code": code, "message": message}}
    )


def create_app(engine: Engine | None = None, *, preload: bool = True) -> FastAPI:
    settings = get_settings() if engine is None else engine.settings
    eng = engine or Engine(settings)
    gate = Gate(settings.stt_max_queue, settings.stt_concurrency)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        tasks: list[asyncio.Task[Any]] = []
        if preload:  # carga en segundo plano: /health responde mientras tanto
            tasks.append(asyncio.create_task(asyncio.to_thread(_try_load, eng)))
        if settings.stt_keepwarm_minutes > 0:
            tasks.append(
                asyncio.create_task(_keep_warm_loop(eng, gate, settings.stt_keepwarm_minutes))
            )
        yield
        for task in tasks:
            task.cancel()

    app = FastAPI(title="Bizzgrowth ARM STT", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.state.engine, app.state.gate = eng, gate
    retries: set[asyncio.Task[None]] = set()

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return _fail(exc.status, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Nunca se devuelve lo recibido (podría ser el audio): solo dónde falló.
        where = ", ".join(".".join(str(p) for p in e.get("loc", [])) for e in exc.errors()[:3])
        return _fail(422, "VALIDATION_ERROR", f"Datos inválidos: {where}")

    def require_token(x_internal_token: Annotated[str | None, Header()] = None) -> None:
        if x_internal_token is None or not secrets.compare_digest(
            x_internal_token.encode(), settings.ai_internal_token.encode()
        ):
            raise ApiError(401, "UNAUTHORIZED", "Token interno inválido")

    @app.get("/health")
    async def health() -> dict[str, Any]:
        if not eng.ready and eng.error and not eng.loading:
            # El modelo no estaba (aún no se descarga): se reintenta sin esperar una petición.
            retry = asyncio.create_task(asyncio.to_thread(_try_load, eng))
            retries.add(retry)
            retry.add_done_callback(retries.discard)
        return ok(
            {
                "status": "ok",
                "model": settings.stt_model,
                "compute_type": settings.stt_compute_type,
                "ready": eng.ready,
                "error": eng.error,
                "busy": gate.busy,
                "active": gate.active,
                "concurrency": gate.concurrency,
                "waiting": gate.waiting,
                "load_ms": eng.load_ms,
                "warmup_ms": eng.warmup_ms,
            }
        )

    @app.post("/transcribe", dependencies=[Depends(require_token)])
    async def transcribe(payload: TranscribeIn) -> dict[str, Any]:
        audio = _decode(payload.audio_base64, settings.stt_max_mb)
        async with gate.slot():
            try:
                result = await asyncio.to_thread(eng.transcribe, audio, payload.vocabulary)
            except AudioError as exc:
                raise ApiError(exc.status, exc.code, exc.message) from exc
            except ModelUnavailable as exc:
                raise ApiError(503, "MODEL_UNAVAILABLE", "El modelo no está disponible") from exc
            except TranscriptionTimeout as exc:
                raise ApiError(504, "TIMEOUT", "La transcripción tardó demasiado") from exc
        m = result.marked
        logger.info(
            "[stt] %.1f s de audio en %d ms (%d palabras, %d dudosas, %d marcas)",
            m.duration,
            result.decode_ms + result.transcribe_ms,
            m.words,
            m.doubtful_words,
            m.markers,
        )
        return ok(
            {
                "text": m.text,
                "understood": m.understood,
                "model": settings.stt_model,
                "duration_s": m.duration,
                "words": m.words,
                "doubtful_words": m.doubtful_words,
                "unclear_segments": m.unclear_segments,
                "unclear_seconds": m.unclear_seconds,
                "markers": m.markers,
                "notes": m.notes,
                "language_probability": result.language_probability,
                "decode_ms": result.decode_ms,
                "transcribe_ms": result.transcribe_ms,
            }
        )

    return app


async def keep_warm_once(eng: Engine, gate: Gate, minutes: int) -> bool:
    """Una pasada de mantenimiento si hace falta: modelo listo, sin uso en `minutes` y el
    transcriptor LIBRE (ni activo ni con cola). Nunca hace esperar a una nota real."""
    if not eng.ready or gate.active or gate.waiting or eng.idle_minutes() < minutes:
        return False
    async with gate.slot():
        ms = await asyncio.to_thread(eng.keep_warm)
    logger.info("[stt] mantenimiento: modelo caliente (%d ms)", ms)
    return True


async def _keep_warm_loop(eng: Engine, gate: Gate, minutes: int) -> None:
    while True:
        await asyncio.sleep(60)
        with suppress(Exception):  # el mantenimiento nunca tumba el servicio
            await keep_warm_once(eng, gate, minutes)


def _try_load(eng: Engine) -> None:
    with suppress(ModelUnavailable):  # ya quedó en el registro y en /health
        eng.load()


def _decode(data: str, max_mb: int) -> bytes:
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ApiError(422, "INVALID_BASE64", "El contenido no es base64 válido") from exc
    if not raw:
        raise ApiError(422, "EMPTY_AUDIO", "El audio está vacío")
    if len(raw) > max_mb * 1024 * 1024:
        raise ApiError(413, "AUDIO_TOO_LARGE", f"El audio supera {max_mb} MB")
    return raw


def app_factory() -> FastAPI:
    logging.basicConfig(level=get_settings().log_level.upper())
    return create_app()
