"""Motor de transcripción: faster-whisper (CTranslate2) en CPU con int8.

- El modelo se carga UNA vez por proceso (perezoso, en un hilo) desde el volumen de modelos; sin
  Internet (`STT_OFFLINE=true`): si no está descargado, /health lo dice y las peticiones reciben
  503 (la IA sigue con el siguiente proveedor).
- El audio se decodifica con PyAV (`stt/audio.py`; las bibliotecas de FFmpeg vienen dentro de
  la rueda `av`): notas de voz OGG/Opus de WhatsApp, MP3, M4A/AAC, WAV, WebM… sin convertir antes
  ni pasar por el servicio `media`.
- VAD (Silero) quita silencios; idioma fijo `es`; `initial_prompt` con el vocabulario del negocio
  y de los datos de la inmobiliaria; sin condicionar en el texto anterior (evita bucles).
- NUNCA se registra el audio ni lo transcrito: solo duración, tiempos y cifras.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Any

from stt.audio import SAMPLE_RATE, AudioError, decode
from stt.confidence import Marked, Segment, Word, mark
from stt.config import Settings

logger = logging.getLogger(__name__)

# Vocabulario fijo del negocio (nada de una ciudad: las ciudades llegan de los datos).
BASE_VOCABULARY = (
    "Nota de voz de un cliente de una inmobiliaria en Colombia: inmueble, apartamento, "
    "apartaestudio, casa, local, lote, arriendo, venta, canon, administración, cédula, visita, "
    "parqueadero, conjunto, estrato, habitaciones, baños, codeudor, millones de pesos."
)
VOCABULARY_MAX_CHARS = 600


__all__ = [
    "AudioError",
    "Engine",
    "ModelUnavailable",
    "Transcript",
    "TranscriptionTimeout",
    "initial_prompt",
]


class TranscriptionTimeout(Exception):
    """Pasó `STT_DEADLINE_SECONDS`: se corta (la IA ya siguió con otro proveedor)."""


class ModelUnavailable(Exception):
    """El modelo no está descargado o no cargó: 503 y la cadena sigue con otro proveedor."""


@dataclass
class Transcript:
    marked: Marked
    language_probability: float
    decode_ms: int
    transcribe_ms: int


def initial_prompt(vocabulary: list[str]) -> str:
    """Vocabulario base + términos de los datos (ciudades, barrios…), sin repetir y con tope."""
    seen: set[str] = set()
    extra: list[str] = []
    for term in vocabulary:
        clean = " ".join(term.split())[:60]
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            extra.append(clean)
    prompt = BASE_VOCABULARY
    if extra:
        prompt += " Lugares y nombres: " + ", ".join(extra) + "."
    return prompt[:VOCABULARY_MAX_CHARS]


def _warmup_samples() -> Any:
    """2 s de tono suave con algo de ruido (determinista): obliga a recorrer codificador y
    decodificador completos sin necesitar un audio real."""
    import numpy as np

    t = np.arange(2 * SAMPLE_RATE, dtype=np.float32) / SAMPLE_RATE
    rng = np.random.default_rng(208)
    wave = 0.05 * np.sin(2 * np.pi * 220 * t) + 0.01 * rng.standard_normal(t.size)
    return wave.astype(np.float32)


class Engine:
    """Modelo cargado una vez; `transcribe` es bloqueante (se llama desde un hilo)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._model: Any = None
        self._error: str | None = None
        self._lock = threading.Lock()
        self.load_ms: int | None = None
        self.warmup_ms: int | None = None
        # Última vez que el modelo trabajó (real o de mantenimiento): para mantenerlo caliente.
        self.last_used = time.monotonic()

    @property
    def ready(self) -> bool:
        return self._model is not None

    @property
    def loading(self) -> bool:
        return self._lock.locked()

    @property
    def error(self) -> str | None:
        return self._error

    def load(self) -> Any:
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            from faster_whisper import WhisperModel  # import pesado: solo al cargar

            started = time.monotonic()
            try:
                model = WhisperModel(
                    self.settings.stt_model,
                    device="cpu",
                    compute_type=self.settings.stt_compute_type,
                    cpu_threads=self.settings.threads_per_job,
                    num_workers=self.settings.stt_concurrency,
                    download_root=self.settings.stt_models_dir,
                    local_files_only=self.settings.stt_offline,
                )
            except Exception as exc:  # sin descargar, carpeta dañada, sin memoria…
                self._error = type(exc).__name__
                logger.warning(
                    "[stt] el modelo %s no cargó (%s)", self.settings.stt_model, self._error
                )
                raise ModelUnavailable(self._error) from exc
            self.load_ms = int((time.monotonic() - started) * 1000)
            # calentamiento ANTES de declararse listo (health no dice «ready» hasta aquí):
            # la primera nota real no paga la inicialización perezosa (~12 s medidos).
            self.warmup_ms = self._warm_up(model)
            self._model = model
            self._error = None
            logger.info(
                "[stt] modelo %s cargado en %d ms y calentado en %d ms",
                self.settings.stt_model,
                self.load_ms,
                self.warmup_ms,
            )
            return self._model

    def _warm_up(self, model: Any) -> int:
        """Una transcripción corta y sintética (sin red, sin audio real) por puesto de trabajo."""
        started = time.monotonic()

        def once() -> None:
            try:
                self._run_sample(model, vad=False)
                # 2026-12-06: también el filtro de voz (Silero, ONNX), que las notas reales usan:
                # sin esto la primera nota pagaba su carga.
                self._run_sample(model, vad=True)
            except Exception as exc:  # el calentamiento nunca tumba el servicio
                logger.warning("[stt] calentamiento incompleto (%s)", type(exc).__name__)

        jobs = [threading.Thread(target=once) for _ in range(self.settings.stt_concurrency)]
        for job in jobs:
            job.start()
        for job in jobs:
            job.join()
        return int((time.monotonic() - started) * 1000)

    def _run_sample(self, model: Any, *, vad: bool) -> None:
        segments, _ = model.transcribe(
            _warmup_samples(),
            language="es",
            beam_size=self.settings.stt_beam_size,
            vad_filter=vad,
            **({"vad_parameters": {"min_silence_duration_ms": 700}} if vad else {}),
            initial_prompt=initial_prompt([]),
            condition_on_previous_text=False,
            word_timestamps=True,
        )
        for _ in segments:
            pass

    def idle_minutes(self) -> float:
        return (time.monotonic() - self.last_used) / 60

    def keep_warm(self) -> int:
        """Transcripción corta de mantenimiento (sin audio real); devuelve los ms. Nunca falla."""
        if self._model is None:
            return 0
        started = time.monotonic()
        try:
            self._run_sample(self._model, vad=True)
        except Exception as exc:
            logger.warning("[stt] mantenimiento incompleto (%s)", type(exc).__name__)
        self.last_used = time.monotonic()
        return int((self.last_used - started) * 1000)

    def decode(self, audio: bytes) -> Any:
        return decode(audio, self.settings.stt_max_seconds)

    def transcribe(self, audio: bytes, vocabulary: list[str]) -> Transcript:
        model = self.load()
        started = time.monotonic()
        self.last_used = started
        samples = self.decode(audio)
        decoded = time.monotonic()
        segments, info = model.transcribe(
            samples,
            language="es",
            beam_size=self.settings.stt_beam_size,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 700},
            initial_prompt=initial_prompt(vocabulary),
            condition_on_previous_text=False,
            word_timestamps=True,
        )
        deadline = decoded + self.settings.stt_deadline_seconds
        parsed: list[Segment] = []
        for s in segments:  # el generador decodifica aquí: este bucle es el trabajo pesado
            parsed.append(
                Segment(
                    text=s.text,
                    start=s.start,
                    end=s.end,
                    avg_logprob=s.avg_logprob,
                    no_speech_prob=s.no_speech_prob,
                    compression_ratio=s.compression_ratio,
                    words=[Word(w.word, w.probability) for w in (s.words or [])],
                )
            )
            if time.monotonic() > deadline:  # no seguir ocupando la CPU si la IA ya no espera
                raise TranscriptionTimeout()
        done = time.monotonic()
        self.last_used = done
        return Transcript(
            marked=mark(parsed, duration=len(samples) / SAMPLE_RATE),
            language_probability=round(float(info.language_probability or 0), 3),
            decode_ms=int((decoded - started) * 1000),
            transcribe_ms=int((done - decoded) * 1000),
        )
