"""Marcar en la transcripción lo que no se entendió, con la confianza de Whisper.

Whisper siempre escribe ALGO, también cuando adivina. Para que el Empleado IA no responda sobre
una palabra inventada (una hora, una cédula, un barrio), cada tramo dudoso se marca:

    [no se entiende]   un segmento entero poco fiable o 3+ palabras dudosas seguidas
    [¿palabra?]        1 o 2 palabras dudosas (se conserva lo que creyó oír, entre signos)

Criterios (los mismos umbrales que usa Whisper para reintentar, más la probabilidad por palabra):

    segmento descartado   no_speech_prob > 0.6 y avg_logprob < -1.0   (silencio o ruido)
    segmento dudoso       avg_logprob < -1.0  o  compression_ratio > 2.4 (repeticiones: alucina)
    palabra dudosa probability < 0.35 (antes 0.45, ver MULTIMEDIA.md §12.1)

Si casi nada se entendió (60 %+ de las palabras dudosas, o ninguna clara) el texto queda VACÍO:
la API responde con honestidad («no pude escucharlo bien, ¿me lo escribes?») o la cadena prueba
con el siguiente proveedor. Este módulo es puro (sin modelo) para probarlo con datos simulados.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

UNCLEAR = "[no se entiende]"
NO_SPEECH_PROB = 0.6
LOW_LOGPROB = -1.0
HIGH_COMPRESSION = 2.4
WORD_DOUBT = 0.35
RUN_AS_UNCLEAR = 3
MOSTLY_UNCLEAR = 0.6

_TRAIL = re.compile(r"([.,;:!?¡¿…»)\"']*)$")
_LEAD = re.compile(r"^([¿¡«(\"']*)")
_SPACES = re.compile(r"\s+")


@dataclass(frozen=True)
class Word:
    text: str
    probability: float


@dataclass(frozen=True)
class Segment:
    text: str
    start: float
    end: float
    avg_logprob: float
    no_speech_prob: float
    compression_ratio: float
    words: Sequence[Word] = ()


@dataclass
class Marked:
    """Transcripción con los tramos dudosos marcados y cifras para el monitor (sin contenido)."""

    text: str
    words: int = 0
    doubtful_words: int = 0
    unclear_segments: int = 0
    unclear_seconds: float = 0.0
    duration: float = 0.0
    markers: int = 0
    notes: list[str] = field(default_factory=list)

    @property
    def understood(self) -> bool:
        return bool(self.text)


def _doubt(raw: str) -> str:
    """1–2 palabras dudosas → `[¿así?]` (la puntuación de los bordes queda fuera del corchete)."""
    core = raw.strip()
    first = _LEAD.match(core)
    lead = first.group(1) if first else ""
    core = core[len(lead) :]
    last = _TRAIL.search(core)
    trail = last.group(1) if last else ""
    core = core[: len(core) - len(trail)] if trail else core
    core = core.strip(" ¿?¡!")
    return f"{lead}[¿{core}?]{trail}" if core else ""


def _mark_words(words: Sequence[Word]) -> tuple[list[str], int, int]:
    """Palabras → piezas con las dudas marcadas; devuelve (piezas, dudosas, marcas).

    Cada pieza conserva el espacio con que Whisper la separó (« 2», «.500» van pegadas: así las
    cifras y la puntuación no se parten)."""
    out: list[str] = []
    run: list[str] = []
    doubtful = markers = 0

    def flush() -> None:
        nonlocal markers
        if not run:
            return
        space = " " if run[0][:1].isspace() else ""
        text = "".join(run)
        piece = UNCLEAR if len(text.split()) >= RUN_AS_UNCLEAR else _doubt(text)
        if piece:
            out.append(space + piece)
            markers += 1
        run.clear()

    for w in words:
        if not w.text.strip():
            continue
        glued = not w.text[:1].isspace()  # sigue a la anterior sin espacio («2» «.500»)
        if w.probability < WORD_DOUBT:
            doubtful += 1
            if glued and not run and out and out[-1].strip() != UNCLEAR:
                run.append(out.pop())  # la cifra entera queda dudosa, no solo un pedazo
            run.append(w.text)
        elif glued and run:
            run.append(w.text)
        else:
            flush()
            out.append(w.text)
    flush()
    return out, doubtful, markers


def _join(segments: Iterable[list[str]]) -> str:
    """Une los segmentos (con espacio entre ellos) sin repetir `[no se entiende]` seguidos."""
    out: list[str] = []
    for pieces in segments:
        for i, piece in enumerate(pieces):
            if piece.strip() == UNCLEAR and out and out[-1].strip() == UNCLEAR:
                continue
            if i == 0 and out and not piece[:1].isspace():
                piece = " " + piece
            out.append(piece)
    return _SPACES.sub(" ", "".join(out)).strip()


def mark(segments: Iterable[Segment], duration: float = 0.0) -> Marked:
    pieces: list[list[str]] = []
    result = Marked(text="", duration=round(duration, 2))
    clear_words = 0
    for seg in segments:
        if seg.no_speech_prob > NO_SPEECH_PROB and seg.avg_logprob < LOW_LOGPROB:
            continue  # silencio o ruido: Whisper suele inventar aquí
        n_words = len(seg.words) or len(seg.text.split())
        if seg.avg_logprob < LOW_LOGPROB or seg.compression_ratio > HIGH_COMPRESSION:
            result.words += n_words
            result.doubtful_words += n_words
            result.unclear_segments += 1
            result.unclear_seconds += max(0.0, seg.end - seg.start)
            result.markers += 1
            pieces.append([f" {UNCLEAR}"])
            continue
        if not seg.words:  # sin marcas de tiempo por palabra: el segmento tal cual
            text = seg.text.strip()
            if text:
                pieces.append([f" {text}"])
                result.words += n_words
                clear_words += n_words
            continue
        marked, doubtful, markers = _mark_words(seg.words)
        result.words += n_words
        result.doubtful_words += doubtful
        result.markers += markers
        clear_words += n_words - doubtful
        pieces.append(marked)
    result.unclear_seconds = round(result.unclear_seconds, 2)
    if not clear_words or (result.words and result.doubtful_words / result.words >= MOSTLY_UNCLEAR):
        result.notes.append("mostly_unclear" if clear_words else "nothing_clear")
        return result
    result.text = _join(pieces)
    return result
