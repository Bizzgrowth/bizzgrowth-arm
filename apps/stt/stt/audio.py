"""Audio → muestras mono de 16 kHz (float32) con PyAV, sin ffmpeg aparte.

PyAV trae dentro las bibliotecas de FFmpeg: lee las notas de voz de WhatsApp (OGG/Opus) y los
demás audios (MP3, M4A/AAC, WAV, WebM, AMR…). Se decodifica por partes y se corta apenas pasa del
tope de duración: un archivo enorme nunca llega entero a la memoria. (No se usa
`faster_whisper.decode_audio`: depende de opciones de PyAV que cambian entre versiones.)
"""

from __future__ import annotations

import io
from itertools import chain
from typing import Any

SAMPLE_RATE = 16_000
MIN_SECONDS = 0.3


class AudioError(Exception):
    """Archivo ilegible, vacío o demasiado largo (`code` para la respuesta, nunca el contenido)."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def decode(audio: bytes, max_seconds: int) -> Any:
    import av
    import numpy as np

    limit = max_seconds * SAMPLE_RATE
    chunks: list[Any] = []
    total = 0
    try:
        with av.open(io.BytesIO(audio), mode="r") as container:
            if not container.streams.audio:
                raise AudioError(422, "INVALID_AUDIO", "El archivo no tiene audio")
            stream = container.streams.audio[0]
            resampler = av.AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
            # Cuadro a cuadro; el None final vacía el remuestreador.
            for frame in chain(container.decode(stream), [None]):
                for out in resampler.resample(frame):
                    data = out.to_ndarray().reshape(-1)
                    total += data.shape[0]
                    if total > limit:
                        raise AudioError(413, "AUDIO_TOO_LONG", f"El audio supera {max_seconds} s")
                    chunks.append(data)
    except AudioError:
        raise
    except Exception as exc:  # formato desconocido o archivo dañado
        raise AudioError(422, "INVALID_AUDIO", "No se pudo leer el audio") from exc
    if total < MIN_SECONDS * SAMPLE_RATE:
        raise AudioError(422, "EMPTY_AUDIO", "El audio está vacío")
    return np.concatenate(chunks).astype(np.float32) / 32768.0
