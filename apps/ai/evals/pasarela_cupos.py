"""Cupos libres de la pasarela simulada: mismas reglas que `get-free-slots` de la API.

Cupo = franjas del propietario (si tiene) ∩ horario del equipo (sin franjas propias del asesor) −
citas activas (de la propiedad y del asesor único, con 15 min de margen tras cada visita) −
festivos de Colombia − anticipación mínima (2 h) − más allá del horizonte (14 días). Pasos de
30 min y visitas de 60 min (valores por defecto del nodo Agendamiento). Las fechas se manejan en
la hora local de la inmobiliaria con el offset fijo de Bogotá (sin horario de verano).
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Any

from evals.esquema import HorarioEquipo, Propiedad
from evals.pasarela_base import ACTIVAS, CitaSim

DURACION_MIN = 60
MARGEN_MIN = 15
ANTICIPACION_H = 2
HORIZONTE_DIAS = 14
PASO_MIN = 30
CUPOS_POR_DIA = 3
LIMITE = 9

DIAS_ES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES_ES = [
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


def _pascua(anio: int) -> dt.date:
    a, b, c = anio % 19, anio // 100, anio % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    lx = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * lx) // 451
    mes = (h + lx - 7 * m + 114) // 31
    dia = (h + lx - 7 * m + 114) % 31 + 1
    return dt.date(anio, mes, dia)


def _lunes(d: dt.date) -> dt.date:
    return d + dt.timedelta(days=(7 - d.weekday()) % 7)


def festivos(anio: int) -> set[dt.date]:
    """Festivos de Colombia (Ley 51 de 1983 y Semana Santa), como `contracts/business-days.ts`."""
    fijos = [(1, 1), (5, 1), (7, 20), (8, 7), (12, 8), (12, 25)]
    movibles = [(1, 6), (3, 19), (6, 29), (8, 15), (10, 12), (11, 1), (11, 11)]
    out = {dt.date(anio, m, d) for m, d in fijos}
    out |= {_lunes(dt.date(anio, m, d)) for m, d in movibles}
    p = _pascua(anio)
    out |= {p + dt.timedelta(days=n) for n in (-3, -2, 43, 64, 71)}
    return out


def etiqueta(inicio: dt.datetime) -> str:
    """«sábado 28 de noviembre, 10:00 a. m.» (como el `label` de la API)."""
    hora = inicio.hour % 12 or 12
    sufijo = "a. m." if inicio.hour < 12 else "p. m."
    return (
        f"{DIAS_ES[inicio.weekday()]} {inicio.day} de {MESES_ES[inicio.month - 1]}, "
        f"{hora}:{inicio.minute:02d} {sufijo}"
    )


def cupo(inicio: dt.datetime) -> dict[str, Any]:
    fin = inicio + dt.timedelta(minutes=DURACION_MIN)
    return {"start": inicio.isoformat(), "end": fin.isoformat(), "label": etiqueta(inicio)}


def _min(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


@dataclass
class Agenda:
    """Datos de una propiedad para calcular sus cupos."""

    prop: Propiedad
    pid: str
    equipo: HorarioEquipo | None
    citas: list[CitaSim]
    ahora: dt.datetime

    def _ventanas(self, dia_js: int) -> list[tuple[int, int]]:
        equipo = self.equipo or HorarioEquipo()
        if dia_js not in equipo.dias:
            return []
        base = (_min(equipo.inicio), _min(equipo.fin))
        franjas = self.prop.propietario.franjas if self.prop.propietario else []
        if not franjas:
            return [base]
        out = []
        for f in franjas:
            if f.dia == dia_js:
                desde, hasta = max(base[0], _min(f.inicio)), min(base[1], _min(f.fin))
                if hasta > desde:
                    out.append((desde, hasta))
        return out

    def motivo(self, inicio: dt.datetime, ignorar: str | None = None) -> str | None:
        """None si el cupo sirve; si no, el `reason` del 409 de la API."""
        if inicio < self.ahora + dt.timedelta(hours=ANTICIPACION_H):
            return "too_soon"
        if inicio > self.ahora + dt.timedelta(days=HORIZONTE_DIAS):
            return "beyond_horizon"
        local = inicio.astimezone(self.ahora.tzinfo)
        dia_js = (local.weekday() + 1) % 7
        if local.date() in festivos(local.year) or not self._ventanas(dia_js):
            return "closed_day"
        desde = local.hour * 60 + local.minute
        hasta = desde + DURACION_MIN
        if not any(a <= desde and hasta <= b for a, b in self._ventanas(dia_js)):
            return "outside_availability"
        fin_asesor = inicio + dt.timedelta(minutes=DURACION_MIN + MARGEN_MIN)
        for c in self.citas:
            if c.id == ignorar or c.status not in ACTIVAS:
                continue
            otro = dt.datetime.fromisoformat(c.scheduled_at)
            otro_fin = otro + dt.timedelta(minutes=c.duration_minutes + MARGEN_MIN)
            if inicio < otro_fin and otro < fin_asesor:
                return "slot_taken"
        return None

    def libres(self, desde: dt.date | None = None, limite: int = LIMITE) -> list[dict[str, Any]]:
        tz = self.ahora.tzinfo
        dia = max(desde or self.ahora.date(), self.ahora.date())
        out: list[dict[str, Any]] = []
        while dia <= (self.ahora + dt.timedelta(days=HORIZONTE_DIAS)).date() and len(out) < limite:
            del_dia = []
            for minuto in range(0, 24 * 60, PASO_MIN):
                inicio = dt.datetime.combine(dia, dt.time(minuto // 60, minuto % 60), tzinfo=tz)
                if self.motivo(inicio) is None:
                    del_dia.append(inicio)
            if del_dia:
                # Repartidos en el día (primero, del medio y último), como la API.
                k = min(CUPOS_POR_DIA, len(del_dia))
                idx = sorted({round(i * (len(del_dia) - 1) / max(1, k - 1)) for i in range(k)})
                for i in idx:
                    if len(out) < limite:
                        out.append(cupo(del_dia[i]))
            dia += dt.timedelta(days=1)
        return out

    def alternativas(self, pedido: dt.datetime, cuantas: int = 3) -> list[dict[str, Any]]:
        """Los cupos libres más cercanos a la hora pedida (como las `alternatives` de la API)."""
        todos = self.libres(limite=60)
        todos.sort(key=lambda s: abs(dt.datetime.fromisoformat(s["start"]) - pedido))
        return sorted(todos[:cuantas], key=lambda s: s["start"])
