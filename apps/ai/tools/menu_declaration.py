"""Declaración de `ofrecer_opciones` (menús que se pulsan en WhatsApp).

No forma parte de `DECLARATIONS` (la lista paritaria con `ASSISTANT_TOOLS` de contracts, que la
inmobiliaria activa por nodos): se ofrece al modelo SOLO si la petición trae `menus` encendidos
(«Usar menús de opciones» en Empleado IA › Mensajes). Los textos de las opciones los pone la
inmobiliaria; el modelo solo elige el caso y, en horarios, los cupos reales que ofrece.
"""

from __future__ import annotations

from typing import Any

MENU_TOOL = "ofrecer_opciones"

MENU_DECLARATION: dict[str, Any] = {
    "name": MENU_TOOL,
    "description": (
        "Agrega a tu respuesta un MENÚ de opciones que el cliente pulsa (o responde con el "
        "número). Una vez por turno. Casos: 'despues_de_inmueble' (presentaste UN inmueble), "
        "'despues_de_listado' (listaste 2+ inmuebles), 'horarios' (ofreces cupos de "
        "consultar_disponibilidad: pasa sus `start` exactos en `horarios`), 'cierre' (cierras "
        "sin pregunta abierta). El menú COMPLEMENTA, no reemplaza: tu texto trae igual la "
        "respuesta completa (el dato pedido o el listado numerado con sus datos)."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "caso": {
                "type": "STRING",
                "description": (
                    "'despues_de_inmueble', 'despues_de_listado', 'horarios' o 'cierre'."
                ),
            },
            "horarios": {
                "type": "ARRAY",
                "items": {"type": "STRING"},
                "description": "Solo con 'horarios': los `start` ISO de los cupos que ofreces.",
            },
        },
        "required": ["caso"],
    },
}

EXTRA_DECLARATIONS: list[dict[str, Any]] = [MENU_DECLARATION]
