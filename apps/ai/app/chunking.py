"""Partición de documentos en fragmentos para RAG (sin IA, determinista)."""

from __future__ import annotations

import re

_SENTENCE_SPLIT = re.compile(r"(?<=[.!?…])\s+")


def _split_long(paragraph: str, max_chars: int) -> list[str]:
    """Divide un párrafo largo por oraciones y, si hace falta, por palabras."""
    pieces: list[str] = []
    current = ""
    for sentence in _SENTENCE_SPLIT.split(paragraph):
        while len(sentence) > max_chars:  # oración gigante: corte por palabras
            cut = sentence.rfind(" ", 0, max_chars)
            cut = cut if cut > 0 else max_chars
            if current:
                pieces.append(current)
                current = ""
            pieces.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if current and len(current) + 1 + len(sentence) > max_chars:
            pieces.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def _tail(text: str, overlap: int) -> str:
    """Últimos `overlap` caracteres, empezando en un límite de palabra."""
    if overlap <= 0 or len(text) <= overlap:
        return "" if overlap <= 0 else text
    tail = text[-overlap:]
    space = tail.find(" ")
    return tail[space + 1 :] if space != -1 else tail


def chunk_text(text: str, max_chars: int = 1000, overlap: int = 150) -> list[str]:
    """Agrupa párrafos hasta `max_chars` con solape de `overlap` caracteres entre fragmentos."""
    overlap = min(overlap, max_chars // 2)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
    units: list[str] = []
    for p in paragraphs:
        if not p:
            continue
        units.extend(_split_long(p, max_chars) if len(p) > max_chars else [p])

    chunks: list[str] = []
    current = ""
    for unit in units:
        if current and len(current) + 2 + len(unit) > max_chars:
            chunks.append(current)
            seed = _tail(current, overlap)
            current = (
                f"{seed}\n\n{unit}" if seed and len(seed) + 2 + len(unit) <= max_chars else unit
            )
        else:
            current = f"{current}\n\n{unit}" if current else unit
    if current:
        chunks.append(current)
    return chunks
