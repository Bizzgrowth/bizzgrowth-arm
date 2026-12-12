"""Menús de opciones (entrada `menus` y salida `quick_replies` de `/agent/run`).

La API manda los menús que la inmobiliaria tiene encendidos (`modules/messaging/menus/from-ai.ts`)
y arma el mensaje con SUS textos; el modelo solo elige el CASO con `ofrecer_opciones` y, en los
dinámicos, los cupos reales (horarios) o los inmuebles que listó. Esquema tolerante: un bloque
ilegible se ignora (el turno sale solo con texto) y queda el aviso en `warnings`.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

MenuCase = Literal["after_property", "after_listing", "offer_slots", "closing"]

# Nombre del caso para el modelo (en español) → caso de contracts (`MENU_CASES`).
TOOL_CASES: dict[str, MenuCase] = {
    "despues_de_inmueble": "after_property",
    "despues_de_listado": "after_listing",
    "horarios": "offer_slots",
    "cierre": "closing",
}

# Ids de las opciones (prefijo `menu:` de contracts, `catalog.ts`).
MENU_PREFIX = "menu:"
SLOT_PREFIX = "menu:slot:"
PROPERTY_PREFIX = "menu:prop:"


class _Loose(BaseModel):
    model_config = ConfigDict(extra="ignore")


class MenuOptionIn(_Loose):
    action: str = Field(max_length=40)
    title: str = Field(max_length=40)


class StaticCaseIn(_Loose):
    enabled: bool = False
    options: list[MenuOptionIn] = Field(default_factory=list, max_length=10)


class DynamicCaseIn(_Loose):
    enabled: bool = False
    max_options: int = Field(default=3, ge=2, le=10)


class MenuCasesIn(_Loose):
    after_property: StaticCaseIn = Field(default_factory=StaticCaseIn)
    closing: StaticCaseIn = Field(default_factory=StaticCaseIn)
    after_listing: DynamicCaseIn = Field(default_factory=DynamicCaseIn)
    offer_slots: DynamicCaseIn = Field(default_factory=DynamicCaseIn)


class MenusIn(_Loose):
    enabled: bool = False
    cases: MenuCasesIn = Field(default_factory=MenuCasesIn)

    def case_on(self, case: MenuCase) -> bool:
        return self.enabled and bool(getattr(self.cases, case).enabled)


class QuickReplyOptionOut(BaseModel):
    id: str
    title: str
    description: str | None = None


class QuickRepliesOut(BaseModel):
    """Menú del turno: el caso y, en los dinámicos, las opciones; en los fijos, lo que se omite."""

    menu: MenuCase
    options: list[QuickReplyOptionOut] = Field(default_factory=list, max_length=10)
    omit: list[str] = Field(default_factory=list, max_length=10)
