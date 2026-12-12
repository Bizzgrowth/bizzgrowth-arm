"""Fecha y hora en la zona de la inmobiliaria (texto legible, offset y ejemplo ISO)."""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
]


def tz_info(tz_name: str) -> tuple[ZoneInfo | datetime.tzinfo, str]:
    try:
        return ZoneInfo(tz_name), tz_name
    except (ZoneInfoNotFoundError, ValueError):
        return datetime.UTC, "UTC"


def localize(now: datetime.datetime, tz_name: str) -> datetime.datetime:
    tz, _ = tz_info(tz_name)
    return (now if now.tzinfo else now.replace(tzinfo=datetime.UTC)).astimezone(tz)


def format_now(now: datetime.datetime, tz_name: str) -> tuple[str, str, str, str]:
    """Devuelve (texto legible, nombre tz efectivo, offset `-05:00`, ejemplo ISO) en la tz del tenant."""
    _, effective = tz_info(tz_name)
    local = localize(now, tz_name)
    offset = local.strftime("%z")
    offset = f"{offset[:3]}:{offset[3:]}" if offset else "+00:00"
    legible = (
        f"{DIAS[local.weekday()]} {local.day} de {MESES[local.month - 1]} de {local.year}, "
        f"{local:%H:%M} ({effective}, UTC{offset})"
    )
    example = local.replace(hour=10, minute=0, second=0, microsecond=0).isoformat()
    return legible, effective, offset, example


def greeting_for(now: datetime.datetime, tz_name: str) -> str:
    """«buenos días» (5–11:59), «buenas tardes» (12–18:59) o «buenas noches», en la hora
    LOCAL de la inmobiliaria (producción: a las 17:50 de Bogotá respondió «Buen día»)."""
    hour = localize(now, tz_name).hour
    if 5 <= hour < 12:
        return "buenos días"
    if 12 <= hour < 19:
        return "buenas tardes"
    return "buenas noches"
