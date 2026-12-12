"""(opcional): transcribe con el modelo REAL un audio generado aquí mismo (libre de derechos).

Se salta si no hay modelo descargado o no hay `espeak-ng` (voz sintética, sin derechos de terceros):

    STT_TEST_MODELS_DIR=/ruta/a/modelos STT_TEST_MODEL=small uv run pytest tests/test_modelo_real.py -s

(descarga previa: `STT_MODELS_DIR=/ruta/a/modelos uv run python -m stt.download small`). Imprime el
tiempo y el factor de tiempo real para comparar modelos; las cifras medidas están en
docs/arquitectura/MULTIMEDIA.md §12.1.
"""

import os
import shutil
import subprocess
import time

import pytest

from stt.config import Settings
from stt.engine import Engine

MODELS_DIR = os.environ.get("STT_TEST_MODELS_DIR")
MODEL = os.environ.get("STT_TEST_MODEL", "small")
TEXT = (
    "Hola, buenas tardes. Vi el apartamento de Laureles en arriendo y quisiera agendar una "
    "visita el sábado a las diez de la mañana."
)

pytestmark = [
    pytest.mark.modelo,
    pytest.mark.skipif(not MODELS_DIR, reason="sin STT_TEST_MODELS_DIR (modelo descargado)"),
    pytest.mark.skipif(not shutil.which("espeak-ng"), reason="sin espeak-ng para generar el audio"),
]


def test_transcribe_un_audio_sintetico_y_mide(tmp_path) -> None:
    wav = tmp_path / "nota.wav"
    subprocess.run(  # noqa: S603 — binario local fijo, texto propio
        ["espeak-ng", "-v", "es-419", "-s", "165", "-w", str(wav), TEXT],  # noqa: S607
        check=True,
        capture_output=True,
    )
    eng = Engine(
        Settings(
            ai_internal_token="x" * 20,
            stt_model=MODEL,
            stt_models_dir=MODELS_DIR or "",
            stt_threads=2,
        )
    )
    eng.load()
    started = time.monotonic()
    result = eng.transcribe(wav.read_bytes(), ["Medellín", "Laureles"])
    took = time.monotonic() - started
    m = result.marked
    print(f"\n[{MODEL}] {m.duration:.1f} s de audio en {took:.1f} s (x{took / m.duration:.2f})")
    print(f"[{MODEL}] {m.text}")
    assert m.understood
    lower = m.text.lower()
    assert "apartamento" in lower and "visita" in lower and "sábado" in lower
