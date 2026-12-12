"""Descarga el modelo de Whisper al volumen, UNA vez (servicio `stt-modelo` del compose).

    python -m stt.download            # el de STT_MODEL
    python -m stt.download small      # otro (para probar; luego STT_MODEL=small)

Si ya está en el volumen no toca la red y termina enseguida (así `stt-modelo` puede correr en cada
`up` sin costo). El servicio `stt` vive en la red interna sin Internet: solo este paso sale (por la
red `salida`) y solo a Hugging Face. No necesita el token interno (no atiende peticiones).
"""

from __future__ import annotations

import os
import sys
import time

from stt.config import Settings

DEFAULT_MODEL = Settings.model_fields["stt_model"].default
DEFAULT_DIR = Settings.model_fields["stt_models_dir"].default


def main(argv: list[str]) -> int:
    from faster_whisper.utils import download_model

    name = argv[1] if len(argv) > 1 else os.environ.get("STT_MODEL") or DEFAULT_MODEL
    folder = os.environ.get("STT_MODELS_DIR") or DEFAULT_DIR
    started = time.monotonic()
    try:
        path = download_model(name, cache_dir=folder, local_files_only=True)
    except Exception as exc:  # no está (o incompleto): se descarga
        print(f"[stt] {name} no está en el volumen ({type(exc).__name__})")
    else:
        print(f"[stt] modelo {name} ya está en {path}")
        return 0
    print(f"[stt] descargando {name} a {folder}…")
    path = download_model(name, cache_dir=folder)
    print(f"[stt] modelo {name} listo en {path} ({time.monotonic() - started:.0f} s)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
