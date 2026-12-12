"""Configuración del servicio de transcripción propio (variables de entorno)."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Secretos que se pueden dar como `NOMBRE_FILE=/run/secrets/x` (mismo patrón que apps/ai).
SECRET_FIELDS = ("ai_internal_token",)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # El MISMO token interno que la API usa con la IA (cabecera X-Internal-Token): solo el servicio
    # de IA llama aquí. Mínimo 16 caracteres, como en apps/ai.
    ai_internal_token: str = Field(min_length=16)

    # Modelo de faster-whisper (nombre del catálogo o ruta a una carpeta CTranslate2). Por defecto
    # `small`: con 2 CPU es ~3× más rápido que `large-v3-turbo` (≈10 s por nota corta frente a
    # ≈31 s) y ocupa ~0,5 GB frente a ~1,2 GB; lo que no entiende queda marcado y la IA pregunta.
    # `large-v3-turbo` es más preciso: se elige aquí si el servidor lo mueve rápido (medir con
    # `python -m stt.bench`). Mediciones: docs/arquitectura/MULTIMEDIA.md §12.1.
    stt_model: str = "small"
    # int8 en CPU: ~4× menos memoria que float32 y más rápido, sin pérdida apreciable en español.
    stt_compute_type: Literal["int8", "int8_float32", "float32"] = "int8"
    # Hilos de CTranslate2 EN TOTAL: igual a las CPU del contenedor (compose: `cpus: 2`). Se
    # reparten entre las transcripciones simultáneas: `stt_threads // stt_concurrency`
    # por transcripción (mínimo 1), así el servicio nunca usa más núcleos que los asignados.
    stt_threads: int = Field(default=2, ge=1, le=16)
    # Transcripciones a la vez (medido: docs/arquitectura/MULTIMEDIA.md §12.1). Comparten
    # UN solo modelo en memoria (`num_workers` de CTranslate2).
    stt_concurrency: int = Field(default=2, ge=1, le=8)
    # Las que llegan con todos los puestos ocupados esperan en una cola CORTA. Más allá → 503
    # `QUEUE_FULL` al instante y la IA sigue con el siguiente proveedor de la cadena (o la API
    # responde «no pude escuchar tu audio»): no se acumula trabajo en el VPS ni se cuelga a nadie.
    stt_max_queue: int = Field(default=2, ge=0, le=20)
    # Topes del archivo: tamaño (MB) y duración (s) tras decodificar. Por encima → 413.
    stt_max_mb: int = Field(default=25, ge=1, le=100)
    stt_max_seconds: int = Field(default=900, ge=10, le=3600)
    # Haz de búsqueda: 1 (voraz) es ~2× más rápido que 5 con casi la misma precisión en notas de
    # voz cortas; se deja configurable.
    stt_beam_size: int = Field(default=1, ge=1, le=10)
    # Plazo de una transcripción: pasado, se corta (504) y la CPU queda libre. Un poco MENOS que
    # el plazo con que la IA espera (`STT_TIMEOUT_SECONDS` de apps/ai, 160 s por defecto).
    stt_deadline_seconds: int = Field(default=150, ge=5, le=900)
    # Carpeta del volumen con los modelos (se descargan UNA vez con `python -m stt.download`).
    stt_models_dir: str = "/models"
    # Sin Internet en producción: el modelo solo se lee del volumen (`stt-modelo` lo descarga).
    stt_offline: bool = True
    # Mantener caliente (medido: la primera nota tras 9,5 h sin uso tardó 14,8 s
    # por 6,9 s de audio; caliente, 4–6 s): si pasan estos minutos sin transcribir, se hace una
    # transcripción corta de mantenimiento (≈2 s de CPU) SOLO si el transcriptor está libre.
    # 0 = apagado.
    stt_keepwarm_minutes: int = Field(default=10, ge=0, le=240)
    log_level: str = "info"

    @property
    def threads_per_job(self) -> int:
        return max(1, self.stt_threads // self.stt_concurrency)

    @model_validator(mode="before")
    @classmethod
    def _secret_files(cls, values: dict[str, Any]) -> dict[str, Any]:
        """`X_FILE` (archivo, sin el salto final) gana sobre `X`; `X=` vacío = sin valor."""
        out = {k: v for k, v in values.items() if v != ""}
        for name in SECRET_FIELDS:
            path = os.environ.get(f"{name.upper()}_FILE")
            if path:
                try:
                    text = Path(path).read_text(encoding="utf-8")
                except OSError as exc:
                    raise ValueError(
                        f"{name.upper()}_FILE: no se pudo leer {path} ({type(exc).__name__})"
                    ) from exc
                out[name] = text.removesuffix("\n").removesuffix("\r")
        return out


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
