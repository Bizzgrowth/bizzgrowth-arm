"""Tools de búsqueda de propiedades, actualización del lead y escalación (mixin de ToolRuntime)."""

from __future__ import annotations

from typing import Any

from tools.gateway import GatewayClient
from tools.runtime.common import (
    CLOSE_SUGGESTION_NOTE,
    CLOSING_STATUSES,
    ESCALATION_INFO_NOTE,
    ESCALATION_NOTE,
    ESCALATION_ONCE_NOTE,
    INTEREST_SIGNALS,
    NO_CONTACT_NOTE,
    VALID_LEAD_STATUSES,
    VALID_OPERATION_TYPES,
    VALID_PRIORITIES,
    VALID_PROPERTY_TYPES,
    VALID_REASONS,
    _clean_phone,
    _profile_patch,
    clean_properties,
    compact_property,
    inventory_summary,
    logger,
)
from tools.state import RunState

MAX_SEARCHES_PER_TURN = 2
SUMMARY_FETCH = 10
FALLBACK_OPTIONS = 3
SEARCH_LIMIT_NOTE = (
    "Ya buscaste en este turno (y la búsqueda ya se amplió sola): no vuelvas a buscar. Responde "
    "con lo que encontraste: ofrece lo que sí hay con un dato concreto y propone verlo."
)
ALREADY_SHOWN_NOTE = (
    "Esta misma lista ya se la mostraste hace poco: NO la vuelvas a enviar entera. Responde lo "
    "nuevo que pidió, o pregúntale cuál le interesa (por su número) o comparte el catálogo."
)
RELAXED_LABELS = {
    "price_max": "presupuesto",
    "property_type": "tipo de inmueble",
    "bedrooms_min": "habitaciones",
    "city": "ciudad",
    "zone": "zona",
    "text": "nombre o número",
}
# el número o nombre que dijo el cliente es lo último que se suelta («el 305 de 3
# habitaciones» → primero las habitaciones: mejor el 305 que otro de 3).
RELAX_ORDER = ("price_max", "property_type", "bedrooms_min", "city", "zone", "text")
TEXT_MAX = 120
OPERATION_LABELS = {"rent": "arriendo", "sale": "venta"}


def _count(result: dict[str, Any]) -> int:
    return len(result.get("data", {}).get("properties", [])) if result.get("success") else 0


def widened_note(filters: dict[str, Any], relaxed: list[str], other_operation: bool) -> str:
    """Qué cambió respecto a lo pedido (para que el modelo lo diga y ofrezca lo que sí hay)."""
    if other_operation:
        asked = OPERATION_LABELS.get(str(filters.get("operation_type")), "esa operación")
        return (
            f"No hay nada en {asked} ahora: estas son opciones REALES de otra operación. Dilo "
            "claro en una frase y, en ESTA respuesta, ofrece la mejor con un dato concreto "
            "(proyecto, zona, precio) y propone verla. No prometas avisarle ni repitas preguntas."
        )
    return (
        f"No hay exactamente lo pedido; se amplió: {', '.join(relaxed)}. En ESTA respuesta "
        "muestra estas opciones reales diciendo en qué difieren y propone ver una."
    )


class SearchLeadTools:
    """buscar_propiedades, actualizar_lead y crear_escalacion."""

    gw: GatewayClient
    state: RunState
    max_properties: int
    list_max: int

    # --------------------------------------------------------------- búsqueda

    async def _tool_buscar_propiedades(
        self,
        operation_type: str | None = None,
        property_type: str | None = None,
        price_max: float | None = None,
        bedrooms_min: int | None = None,
        zone: str | None = None,
        city: str | None = None,
        texto: str | None = None,
    ) -> dict[str, Any]:
        if operation_type not in VALID_OPERATION_TYPES:
            operation_type = None
        if property_type not in VALID_PROPERTY_TYPES:
            property_type = None
        if price_max is not None and price_max <= 0:
            price_max = None
        if bedrooms_min is not None and bedrooms_min < 0:
            bedrooms_min = None

        filters: dict[str, Any] = {}
        if operation_type:
            filters["operation_type"] = operation_type
        if property_type:
            filters["property_type"] = property_type
        if price_max is not None:
            filters["price_max"] = price_max
        if bedrooms_min is not None:
            filters["bedrooms_min"] = int(bedrooms_min)
        if zone:
            filters["zone"] = zone
        if city:
            filters["city"] = city
        text = " ".join(str(texto or "").split())[:TEXT_MAX]
        if text:
            filters["text"] = text

        if self.state.search_calls >= MAX_SEARCHES_PER_TURN or self.state.search_widened:
            # ya buscó (y la herramienta ya amplió): responder con lo encontrado, no volver a
            # buscar en el mismo turno (cada búsqueda extra es otra ronda del modelo).
            return {"success": False, "error": SEARCH_LIMIT_NOTE}
        self.state.search_calls += 1
        tid = self.state.tenant_id
        # se piden al menos SUMMARY_FETCH para que el `resumen` cubra el inventario; al
        # modelo le llegan solo `list_max` (lo que puede listar).
        limit = max(self.list_max, SUMMARY_FETCH)
        search = self._search_once
        result, total = await search(tid, filters, limit)
        count = _count(result)
        relaxed: list[str] = []
        other_operation = False

        # Ampliación progresiva SIN cambiar operation_type (comprar != arrendar).
        if result.get("success") and count == 0:
            retry = dict(filters)
            for key in RELAX_ORDER:
                if count > 0:
                    break
                if retry.pop(key, None) is None:
                    continue
                relaxed.append(RELAXED_LABELS[key])
                result, total = await search(tid, retry, limit)
                count = _count(result)
            # sin nada en esa operación → UNA búsqueda del inventario real (lo que sí hay).
            if result.get("success") and count == 0 and retry.get("operation_type"):
                # Alternativas de otra operación: las mejores (destacadas primero), no un listado.
                result, total = await search(tid, {}, min(limit, FALLBACK_OPTIONS))
                count = _count(result)
                other_operation = count > 0

        if result.get("success"):
            data = result["data"]
            fetched = data.get("properties", [])
            resumen = inventory_summary(fetched, total)
            props = fetched[: self.list_max]
            if relaxed or other_operation:
                self.state.search_widened = True
                if props:
                    data["no_exact_match"] = True
                    data["relaxed"] = relaxed
                    data["note"] = widened_note(filters, relaxed, other_operation)
            for p in props:
                if p.get("id"):
                    self.state.properties_seen[p["id"]] = p
            data["total"] = total
            data["shown"] = len(props)
            if total > len(props):
                data["more_in_catalog"] = total - len(props)
            if self._already_shown([p.get("id") for p in props]):
                data["already_shown"] = True
                data["note"] = ALREADY_SHOWN_NOTE
            if resumen and not data.get("already_shown"):
                data["resumen"] = resumen
            data["properties"] = [compact_property(p) for p in props]
            self.state.last_search_meta = {
                "total": total,
                "catalog_url": data.get("catalog_url"),
                "ids": [p.get("id") for p in props if p.get("id")],
            }
            await self._after_search(filters, props)
        return result

    async def _search_once(
        self, tid: str, filters: dict[str, Any], limit: int
    ) -> tuple[dict[str, Any], int]:
        """Una página de `limit` (nunca recorre todo): el total y el enlace los da la API."""
        raw = await self.gw.search_properties(tid, filters, limit)
        original = len((raw.get("data") or {}).get("properties") or []) if raw.get("success") else 0
        api_total = (
            int((raw.get("data") or {}).get("total") or original) if raw.get("success") else 0
        )
        result = clean_properties(raw, limit)
        kept = len(result.get("data", {}).get("properties", [])) if result.get("success") else 0
        # Lo que se descartó (sin precio/fotos) tampoco cuenta en el total.
        return result, max(kept, api_total - (original - kept))

    def _already_shown(self, ids: list[Any]) -> bool:
        """¿Es la MISMA lista que vio hace poco (no se reenvía entera)?"""
        shown = self.state.shown_list or {}
        prev = [i for i in shown.get("ids") or [] if i]
        current = [i for i in ids if i]
        return bool(prev) and len(current) >= 2 and set(current) <= set(prev)

    async def _after_search(self, filters: dict[str, Any], props: list[dict[str, Any]]) -> None:
        """Efectos del buscador: actualizar preferencias del lead y registrar vistas."""
        mapping = {
            "operation_type": "operation_type",
            "property_type": "property_type",
            "price_max": "budget_max",
            "zone": "zone",
            "city": "city",
        }
        lead_update = {dst: filters[src] for src, dst in mapping.items() if filters.get(src)}
        self.state.learn(
            _profile_patch({**lead_update, "bedrooms_min": filters.get("bedrooms_min")})
        )
        if lead_update and (self.state.phone or self.state.lead_id):
            try:
                await self._tool_actualizar_lead(**lead_update)
            except Exception:  # noqa: BLE001
                logger.warning("auto-update de lead falló", exc_info=True)

        if self.state.lead_id:
            new_ids = [
                p["id"]
                for p in props
                if p.get("id") and p["id"] not in self.state.shown_property_ids
            ]
            if new_ids:
                resp = await self.gw.log_property_views(
                    {
                        "tenant_id": self.state.tenant_id,
                        "lead_id": self.state.lead_id,
                        "property_ids": new_ids,
                        "source": "whatsapp_bot",
                    }
                )
                if not resp.get("success"):
                    logger.warning("log-property-views falló: %s", resp.get("error"))

    # ------------------------------------------------------------------- lead

    async def _tool_actualizar_lead(
        self,
        operation_type: str | None = None,
        budget_max: float | None = None,
        budget_min: float | None = None,
        bedrooms_min: int | None = None,
        zone: str | None = None,
        city: str | None = None,
        property_type: str | None = None,
        status: str | None = None,
        name: str | None = None,
        telefono: str | None = None,
        notes: str | None = None,
        objecion: str | None = None,
        fecha: str | None = None,
        propiedad_descartada_id: str | None = None,
        motivo_descarte: str | None = None,
        dato_clave: str | None = None,
        sugerir_cierre: str | None = None,
        motivo_cierre: str | None = None,
        senal_interes: str | None = None,
        no_contactar: bool | None = None,
    ) -> dict[str, Any]:
        # Memoria del turno: lo que el modelo aprendió, aunque la pasarela no lo guarde.
        self.state.learn(
            _profile_patch(
                {
                    "operation_type": operation_type,
                    "budget_max": budget_max,
                    "budget_min": budget_min,
                    "bedrooms_min": bedrooms_min,
                    "zone": zone,
                    "city": city,
                    "property_type": property_type,
                    "name": name,
                    "objecion": objecion,
                    "fecha": fecha,
                    "dato_clave": dato_clave,
                }
            )
        )
        if propiedad_descartada_id:
            known = self.state.properties_seen.get(propiedad_descartada_id) or next(
                (p for p in self.state.shown_properties if p.get("id") == propiedad_descartada_id),
                {},
            )
            self.state.learn(
                {
                    "discarded_properties": [
                        {
                            "id": propiedad_descartada_id,
                            "title": known.get("title"),
                            "reason": motivo_descarte,
                        }
                    ]
                }
            )
        memory_only = any((objecion, fecha, propiedad_descartada_id, dato_clave))
        # Identidad: teléfono (WhatsApp) o el id del lead (Instagram/Messenger pueden no tener
        # teléfono; la API lo acota además con la credencial del turno).
        if not self.state.phone and not self.state.lead_id:
            return {
                "success": False,
                "error": "Cliente sin identificar; no se puede actualizar",
            }
        contact_phone = _clean_phone(telefono)
        # (SEC-28): un cierre (won/lost) nunca se aplica; si el modelo lo pone como estado
        # se convierte en sugerencia para el equipo (la API hace lo mismo como segunda capa).
        if sugerir_cierre not in CLOSING_STATUSES:
            sugerir_cierre = status if status in CLOSING_STATUSES else None
        if status not in VALID_LEAD_STATUSES:
            status = None
        if operation_type not in VALID_OPERATION_TYPES:
            operation_type = None
        if property_type not in VALID_PROPERTY_TYPES:
            property_type = None
        # zod del gateway exige números positivos: se descartan 0 y negativos.
        if budget_max is not None and budget_max <= 0:
            budget_max = None
        if budget_min is not None and budget_min <= 0:
            budget_min = None
        if bedrooms_min is not None and bedrooms_min < 0:
            bedrooms_min = None

        prefs: dict[str, Any] = {}
        if operation_type:
            prefs["operation_type"] = operation_type
        if budget_max is not None:
            prefs["budget_max"] = budget_max
        if budget_min is not None:
            prefs["budget_min"] = budget_min
        if bedrooms_min is not None:
            prefs["bedrooms_min"] = int(bedrooms_min)
        if zone:
            prefs["zones"] = [zone]
        if city:
            prefs["city"] = city
        if property_type:
            prefs["property_type"] = [property_type]

        body: dict[str, Any] = {"tenant_id": self.state.tenant_id}
        if self.state.phone:
            body["phone"] = self.state.phone
        else:
            body["lead_id"] = self.state.lead_id
        if prefs:
            body["preferences"] = prefs
        if status:
            body["status"] = status
        if name:
            body["name"] = name
        if notes:
            body["notes"] = notes
        if contact_phone:
            body["contact_phone"] = contact_phone
        # señal de interés que decide la IA (alimenta la alerta de cliente caliente).
        if senal_interes in INTEREST_SIGNALS:
            body["signals"] = [senal_interes]
        # baja de los mensajes proactivos (Ley 2300). La intención la decide el modelo.
        if no_contactar is True:
            body["no_contact"] = True
        if sugerir_cierre:
            suggestion: dict[str, Any] = {"status": sugerir_cierre}
            if motivo_cierre and motivo_cierre.strip():
                suggestion["reason"] = motivo_cierre.strip()[:500]
            body["close_suggestion"] = suggestion
        if len(body) == 2:
            note = "Guardado en la memoria del cliente" if memory_only else "Sin cambios"
            return {"success": True, "note": note}

        result = await self.gw.update_lead(body)
        if result.get("success"):
            self.state.record_action("lead_updated")
            lead_id = (result.get("data") or {}).get("lead_id")
            if lead_id and not self.state.lead_id:
                self.state.lead_id = lead_id
            if name:
                self.state.lead_name = name
            if (result.get("data") or {}).get("no_contact"):
                self.state.record_action("no_contact")
                return {**result, "note": NO_CONTACT_NOTE}
            if (result.get("data") or {}).get("close_suggestion") == "pending_review":
                self.state.record_action("close_suggested")
                return {**result, "note": CLOSE_SUGGESTION_NOTE}
        return result

    # ------------------------------------------------------------- escalación

    async def _tool_crear_escalacion(
        self,
        reason: str = "user_request",
        reason_detail: str | None = None,
        priority: str = "normal",
    ) -> dict[str, Any]:
        # creó DOS escalaciones (reclamo + «pide los planos»)
        # y llamó crear_escalacion ~90 veces en un turno. Un caso = UNA escalación por
        # turno: el asesor lee la conversación completa; lo demás va en el detalle de la primera.
        if {"escalation_created", "escalation_updated"} & set(self.state.actions):
            return {"success": True, "note": ESCALATION_ONCE_NOTE}
        if reason not in VALID_REASONS:
            reason = "user_request"
        if priority not in VALID_PRIORITIES:
            priority = "normal"
        body: dict[str, Any] = {
            "tenant_id": self.state.tenant_id,
            "reason": reason,
            "priority": priority,
            "origin": "automatic",
        }
        # Nunca se envían UUID vacíos: la API los rechaza (zod .uuid()).
        if self.state.lead_id:
            body["lead_id"] = self.state.lead_id
        if self.state.conversation_id:
            body["conversation_id"] = self.state.conversation_id
        if reason_detail:
            body["reason_detail"] = reason_detail
        if self.state.lead_name:
            body["reporter_name"] = self.state.lead_name

        result = await self.gw.create_escalation(body)
        if result.get("success"):
            # `paused: false` = escalación INFORMATIVA (la API no pausó el chat): el equipo
            # recibe el aviso y el Empleado IA sigue atendiendo.
            holds = (result.get("data") or {}).get("paused", True) is not False
            if holds:
                self.state.escalated = True
            deduped = bool(result.get("deduplicated") or result.get("action") == "updated")
            self.state.record_action("escalation_updated" if deduped else "escalation_created")
            if deduped:
                ticket = (result.get("data") or {}).get("ticket_number", "")
                return {
                    "success": True,
                    "note": "Ya hay una escalación abierta para este cliente; se agregó contexto.",
                    "ticket": ticket,
                }
            # La API pone el asistente en pausa: desde aquí sigue un asesor humano.
            result["note_for_assistant"] = ESCALATION_NOTE if holds else ESCALATION_INFO_NOTE
        return result
