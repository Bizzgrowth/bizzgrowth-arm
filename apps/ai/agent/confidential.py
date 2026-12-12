"""Datos confidenciales que JAMÁS deben llegar al modelo (defensa en el servicio de IA).

La API ya no los envía en el contexto del turno; aquí se quitan además de cada resultado de
herramienta ANTES de dárselo al modelo, por si un endpoint de la pasarela los incluye (p. ej.
`owner_name` de get-owner-availability o el teléfono del asesor en create-appointment).
Lista completa y razones en docs/api/ai-service.md §E. El filtro de SALIDA (lo que el cliente
recibe) vive en la API: apps/api/src/modules/messaging/output-filter.ts.
"""

from __future__ import annotations

from typing import Any

# Claves que se eliminan en cualquier nivel del resultado (comparación sin mayúsculas).
DENY_KEYS = frozenset(
    {
        # Propietario (identidad y contacto).
        "owner",
        "owners",
        "owner_id",
        "owner_name",
        "owner_phone",
        "owner_email",
        "contact_phones",
        "availability_notes",
        # Contacto de personas (otros clientes, asesores, propietarios).
        "phone",
        "phones",
        "email",
        "emails",
        "whatsapp",
        # Notas internas del staff y auditoría.
        "notes",
        "internal_notes",
        "history",
        "audit",
        "audit_log",
        "created_by",
        "updated_by",
        "assigned_to",
        "reporter_name",
        # Comerciales internos.
        "commission",
        "commission_pct",
        "commission_percent",
        "min_price",
        "minimum_price",
        "price_floor",
        "negotiation_margin",
        # Ubicación exacta.
        "latitude",
        "longitude",
        "lat",
        "lng",
        "lon",
        "coordinates",
        "geo",
        # Credenciales.
        "api_key",
        "token",
        "turn_token",
        "secret",
        "password",
        "authorization",
    }
)


def redact_for_model(value: Any) -> Any:
    """Copia del valor sin las claves confidenciales (recursivo en dicts y listas)."""
    if isinstance(value, dict):
        return {
            k: redact_for_model(v)
            for k, v in value.items()
            if not (isinstance(k, str) and k.lower() in DENY_KEYS)
        }
    if isinstance(value, list):
        return [redact_for_model(v) for v in value]
    return value
