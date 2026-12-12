"""Mide la transcripción en ESTE servidor (para elegir STT_MODEL y STT_CONCURRENCY).

    docker compose … run --rm -v /ruta:/audios:ro stt python -m stt.bench /audios/*.ogg

    STT_CONCURRENCY=2 STT_THREADS=2 python -m stt.bench a.ogg b.ogg c.ogg d.ogg
    STT_BENCH_CPUS=2 …    limita el proceso a esos núcleos (simula el contenedor de `cpus: 2`)
    STT_BENCH_MODEL=small …  (o `--modelo small`) otro modelo del catálogo

Imprime solo cifras (duración, tiempo, factor de tiempo real, palabras dudosas y memoria), nunca
el texto: sirve también con un audio real de prueba sin exponer su contenido en la consola.
Con varios audios los transcribe de a `STT_CONCURRENCY` a la vez (como el servicio) y compara el
tiempo total con hacerlo uno tras otro (`STT_THREADS` hilos en total, repartidos entre los puestos).
"""

from __future__ import annotations

import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from stt.config import Settings, get_settings
from stt.engine import Engine, Transcript


def _rss_mb() -> tuple[int, int]:
    now = peak = 0
    try:
        with open("/proc/self/status", encoding="ascii") as status:
            for line in status:
                if line.startswith("VmRSS:"):
                    now = int(line.split()[1]) // 1024
                elif line.startswith("VmHWM:"):
                    peak = int(line.split()[1]) // 1024
    except OSError:  # fuera de Linux no hay /proc
        pass
    return now, peak


def _limit_cpus(count: int) -> None:
    """Fija el proceso a `count` núcleos lógicos separados (0, 2, 4…) para simular el VPS."""
    mask = {i * 2 for i in range(count)}
    if hasattr(os, "sched_setaffinity"):
        os.sched_setaffinity(0, mask)
    elif sys.platform == "win32":
        import ctypes

        bits = sum(1 << i for i in mask)
        kernel = ctypes.windll.kernel32  # type: ignore[attr-defined]
        kernel.SetProcessAffinityMask(kernel.GetCurrentProcess(), bits)


def measure(
    settings: Settings, audios: list[bytes], *, parallel: bool
) -> tuple[float, list[Transcript]]:
    """Tiempo total (s) de transcribir todos los audios (en paralelo hasta `stt_concurrency`)."""
    engine = Engine(settings)
    engine.load()  # carga + calentamiento fuera de la medición
    workers = settings.stt_concurrency if parallel else 1
    started = time.monotonic()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        out = list(pool.map(lambda a: engine.transcribe(a, []), audios))
    return time.monotonic() - started, out


def main(argv: list[str]) -> int:
    paths = [a for a in argv[1:] if not a.startswith("--")]
    model = os.environ.get("STT_BENCH_MODEL")
    if "--modelo" in argv:
        model = argv[argv.index("--modelo") + 1]
        paths = [p for p in paths if p != model]
    if not paths:
        print("uso: python -m stt.bench <audio>… [--modelo small]")
        return 2
    settings = get_settings()
    if model:
        settings = settings.model_copy(update={"stt_model": model})
    if os.environ.get("STT_BENCH_CPUS"):
        _limit_cpus(int(os.environ["STT_BENCH_CPUS"]))
    audios = [Path(p).read_bytes() for p in paths]

    print(
        f"modelo {settings.stt_model} ({settings.stt_compute_type}) · {settings.stt_threads} hilos "
        f"en total · {settings.stt_concurrency} a la vez ({settings.threads_per_job} hilo(s) c/u)"
    )
    started = time.monotonic()
    engine = Engine(settings)
    engine.load()
    print(
        f"carga {engine.load_ms} ms + calentamiento {engine.warmup_ms} ms "
        f"(total {time.monotonic() - started:.1f} s) · memoria {_rss_mb()[0]} MB"
    )
    del engine
    for label, parallel in (("uno tras otro", False), ("en paralelo", True)):
        total, results = measure(settings, audios, parallel=parallel)
        seconds = sum(r.marked.duration for r in results)
        words = sum(r.marked.words for r in results)
        doubtful = sum(r.marked.doubtful_words for r in results)
        print(
            f"{label}: {len(audios)} audios ({seconds:.1f} s de audio) en {total:.1f} s "
            f"(x{total / max(seconds, 0.1):.2f}) · {words} palabras, {doubtful} dudosas"
        )
    now, peak = _rss_mb()
    print(f"memoria {now} MB (pico {peak} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
