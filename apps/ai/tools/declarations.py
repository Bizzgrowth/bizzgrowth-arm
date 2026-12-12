"""Declaraciones de las tools para Gemini (function calling manual).

descripciones más cortas (cada llamada al modelo las envía completas) y tres herramientas
del «Empleado IA»: `ver_propiedad` e `info_inmobiliaria` (solo lectura) y `pausar_conversacion`;
`sin_respuesta` (el turno no necesita respuesta, sin pausar ni escalar);
`buscar_conocimiento` (documentos de la inmobiliaria, solo lectura, con el nodo Conocimiento).
"""

from __future__ import annotations

from typing import Any

from google.genai import types

from tools.menu_declaration import EXTRA_DECLARATIONS


def _obj(properties: dict[str, Any], required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "OBJECT", "properties": properties, "required": required or []}


_S = {"type": "STRING"}
_N = {"type": "NUMBER"}
_I = {"type": "INTEGER"}
_B = {"type": "BOOLEAN"}

DECLARATIONS: list[dict[str, Any]] = [
    {
        "name": "buscar_propiedades",
        "description": (
            "Busca propiedades ACTIVAS según lo que pide el cliente (título, precio, zona, "
            "amenidades, conteo de fotos). price_max = presupuesto MÁXIMO. Todo es opcional."
        ),
        "parameters": _obj(
            {
                "texto": {
                    **_S,
                    "description": (
                        "Número, nombre o conjunto que dijo el cliente ('305', 'Reserva del "
                        "Molino', 'penthouse')."
                    ),
                },
                "operation_type": {**_S, "description": "'rent' arriendo o 'sale' compra."},
                "property_type": {
                    **_S,
                    "description": "'apartment','house','land','commercial','office','warehouse'.",
                },
                "price_max": {**_N, "description": "Presupuesto máximo (moneda local)."},
                "bedrooms_min": {**_I, "description": "Habitaciones mínimas."},
                "zone": {**_S, "description": "Zona o barrio."},
                "city": {**_S, "description": "Ciudad."},
            }
        ),
    },
    {
        "name": "ver_propiedad",
        "description": (
            "Ficha COMPLETA de UNA propiedad activa (descripción, áreas, habitaciones, baños, "
            "parqueaderos, administración, estrato, amenidades, fotos). Úsala para responder "
            "preguntas concretas o resaltar ventajas reales."
        ),
        "parameters": _obj(
            {
                "property_id": {**_S, "description": "UUID (campo 'id') de la propiedad."},
                "codigo": {
                    **_S,
                    "description": "Si no tienes el id: referencia o número ('HOR-305' o '305').",
                },
            }
        ),
    },
    {
        "name": "info_inmobiliaria",
        "description": (
            "Datos públicos de la inmobiliaria: quiénes son, ciudad, horario del equipo, canales "
            "de contacto públicos y enlace al catálogo."
        ),
        "parameters": _obj({}),
    },
    {
        "name": "buscar_conocimiento",
        "description": (
            "Busca en los documentos de la inmobiliaria (políticas, requisitos y papeles para "
            "arrendar o comprar, trámites, condiciones, mascotas, depósitos, preguntas "
            "frecuentes). Úsala ANTES de decir que no sabes algo de la inmobiliaria que no está "
            "en tu contexto. No sirve para buscar inmuebles (eso es buscar_propiedades)."
        ),
        "parameters": _obj(
            {
                "consulta": {
                    **_S,
                    "description": (
                        "Palabras clave de lo que quieres saber, en el idioma de los documentos "
                        "('requisitos arriendo fiador', 'mascotas permitidas')."
                    ),
                },
            },
            ["consulta"],
        ),
    },
    {
        "name": "actualizar_lead",
        "description": "Guarda lo que el cliente cuenta de sí o de lo que busca (solo lo nuevo).",
        "parameters": _obj(
            {
                "operation_type": {**_S, "description": "'rent' o 'sale'."},
                "budget_max": {**_N, "description": "Presupuesto máximo."},
                "budget_min": {**_N, "description": "Presupuesto mínimo."},
                "bedrooms_min": {**_I, "description": "Habitaciones mínimas."},
                "zone": {**_S, "description": "Zona o barrio."},
                "city": {**_S, "description": "Ciudad."},
                "property_type": {**_S, "description": "Tipo de inmueble."},
                "status": {
                    **_S,
                    "description": (
                        "'new','qualified','contacted','interested' o 'negotiating' (nunca un "
                        "cierre: para eso sugerir_cierre)."
                    ),
                },
                "sugerir_cierre": {
                    **_S,
                    "description": (
                        "Solo si dijo claramente que ya cerró: 'won' (compró/arrendó con "
                        "nosotros) o 'lost' (desistió o cerró con otro). Es una sugerencia "
                        "para el equipo; no cambia su estado."
                    ),
                },
                "motivo_cierre": {**_S, "description": "Lo que dijo que indica el cierre."},
                "name": {**_S, "description": "Nombre completo."},
                "telefono": {
                    **_S,
                    "description": "Teléfono que ÉL escribió para que lo llamen (con indicativo).",
                },
                "notes": {**_S, "description": "Notas relevantes."},
                "objecion": {**_S, "description": "Objeción o inquietud ('le parece caro')."},
                "fecha": {**_S, "description": "Fecha o plazo relevante ('se muda en enero')."},
                "propiedad_descartada_id": {**_S, "description": "UUID de una que descartó."},
                "motivo_descarte": {**_S, "description": "Por qué la descartó."},
                "dato_clave": {
                    **_S,
                    "description": "Otro dato o preferencia (crédito, subsidio, mascotas, piso…).",
                },
                "senal_interes": {
                    **_S,
                    "description": (
                        "'financing' si preguntó por crédito, financiación, subsidio o "
                        "leasing para pagar; 'visit_request' si pidió visitar un inmueble."
                    ),
                },
                "no_contactar": {
                    **_B,
                    "description": (
                        "true si pidió (en cualquier idioma) que no le escribamos más por "
                        "iniciativa nuestra: recordatorios, seguimientos, encuestas, promociones."
                    ),
                },
            }
        ),
    },
    {
        "name": "crear_escalacion",
        "description": (
            "Avisa al equipo. TRASPASO (pausa tu atención): pide una persona, queja, negociación, "
            "pago/comprobante, vender/consignar. INFORMATIVA (sigues atendiendo): pregunta que "
            "debe confirmar un asesor (reason='complex_question'). NO es para «no hay lo que pide» "
            "(ofrece alternativas) ni para lo que trae la ficha."
        ),
        "parameters": _obj(
            {
                "reason": {
                    **_S,
                    "description": (
                        "'user_request','complex_question','complaint','negotiation' o 'timeout'."
                    ),
                },
                "reason_detail": {**_S, "description": "Contexto para el asesor."},
                "priority": {**_S, "description": "'normal' (defecto), 'high' o 'critical'."},
            },
            ["reason"],
        ),
    },
    {
        "name": "consultar_disponibilidad",
        "description": (
            "CUPOS LIBRES reales para visitar una propiedad (ya descuenta propietario, asesor, "
            "otras citas y festivos). Sin `hora`: una muestra de cupos para ofrecer (otro día: "
            "`desde`). Con `hora`: dice si ESA hora está libre y, si no, alternativas cercanas."
        ),
        "parameters": _obj(
            {
                "property_id": {**_S, "description": "UUID (campo 'id') de la propiedad."},
                "desde": {**_S, "description": "Fecha YYYY-MM-DD desde la que buscar (opcional)."},
                "hora": {
                    **_S,
                    "description": (
                        "Hora que pidió el cliente: AAAA-MM-DDTHH:MM (hora de la inmobiliaria)."
                    ),
                },
            },
            ["property_id"],
        ),
    },
    {
        "name": "solicitar_cita",
        "description": (
            "Agenda la visita en un cupo de consultar_disponibilidad EN CUANTO el cliente eligió "
            "la hora y tienes su nombre (no esperes un «sí» extra; nunca confirmes solo con "
            "texto). Si el cupo se ocupó, ofrece las `alternatives`."
        ),
        "parameters": _obj(
            {
                "scheduled_at": {
                    **_S,
                    "description": "ISO 8601 con zona, p. ej. 2026-03-15T10:00:00-05:00.",
                },
                "property_id": {**_S, "description": "UUID de la propiedad."},
                "notes": {
                    **_S,
                    "description": (
                        "Asistentes: nombre completo y cédula de CADA persona que va (o «Cédula "
                        "pendiente»); peticiones."
                    ),
                },
                "nombre_cliente": {
                    **_S,
                    "description": (
                        "Nombre que el cliente dio en el chat (el de quien agenda), si ya lo "
                        "dijo; así el aviso al equipo lo muestra bien. Nunca el del perfil."
                    ),
                },
            },
            ["scheduled_at"],
        ),
    },
    {
        "name": "reprogramar_cita",
        "description": (
            "Cambia la hora de una cita ACTIVA (no canceles para reagendar); antes consulta "
            "cupos y confirma la nueva hora con el cliente."
        ),
        "parameters": _obj(
            {
                "scheduled_at": {**_S, "description": "Nueva hora ISO 8601 con zona."},
                "appointment_id": {**_S, "description": "UUID (opcional; defecto: la próxima)."},
                "motivo": {**_S, "description": "Por qué la cambia (opcional)."},
            },
            ["scheduled_at"],
        ),
    },
    {
        "name": "cancelar_cita",
        "description": "Cancela la cita activa del cliente (confírmalo con él antes).",
        "parameters": _obj(
            {
                "motivo": {**_S, "description": "Razón de la cancelación."},
                "appointment_id": {**_S, "description": "UUID (opcional; defecto: la próxima)."},
            }
        ),
    },
    {
        "name": "confirmar_asistencia",
        "description": (
            "Registra si ASISTE o NO cuando responde al recordatorio (confirmación pendiente). "
            "'no' cancela la cita: luego ofrece reagendar."
        ),
        "parameters": _obj(
            {
                "respuesta": {**_S, "description": "'si' o 'no'."},
                "appointment_id": {**_S, "description": "UUID (opcional; defecto: la pendiente)."},
            },
            ["respuesta"],
        ),
    },
    {
        "name": "consultar_historial",
        "description": (
            "Busca en TODO el historial de ESTE cliente (solo el suyo) un detalle que no ves: lo "
            "que dijo, lo que le mostraste, lo acordado. Mensajes literales, del más reciente."
        ),
        "parameters": _obj(
            {
                "texto": {**_S, "description": "Palabras a buscar (todas). Vacío = todos."},
                "rol": {**_S, "description": "'cliente' o 'asistente' (opcional)."},
                "desde": {**_S, "description": "Fecha inicial YYYY-MM-DD (opcional)."},
                "hasta": {**_S, "description": "Fecha final YYYY-MM-DD (opcional)."},
                "pagina": {**_I, "description": "Página (10 mensajes por página)."},
            }
        ),
    },
    {
        "name": "enviar_media",
        "description": (
            "Envía fotos o VIDEO de UNA propiedad que le interesa (vista en este turno): solo "
            "las que la inmobiliaria eligió, en su orden y sin repetir; si pide MÁS, llámala otra "
            "vez. Nunca en un listado."
        ),
        "parameters": _obj(
            {
                "property_id": {**_S, "description": "UUID de la propiedad."},
                "media_type": {**_S, "description": "'image' o 'video'."},
            },
            ["property_id"],
        ),
    },
    {
        "name": "pausar_conversacion",
        "description": (
            "SOLO en casos claros: deja de responder en esta conversación y avisa al equipo con "
            "una nota interna (el cliente no recibe nada). Para otro bot o autorespondedor, abuso, "
            "manipulación repetida o mensajes sin sentido tras varios intentos. Nunca por un "
            "cliente real confundido."
        ),
        "parameters": _obj(
            {
                "motivo": {
                    **_S,
                    "description": "'bot_detected','abuse','jailbreak' o 'gibberish' (spam: "
                    "usa marcar_spam).",
                },
                "detalle": {
                    **_S,
                    "description": "Para el equipo: qué viste y por qué pausas (1-2 frases).",
                },
            },
            ["motivo", "detalle"],
        ),
    },
    {
        "name": "marcar_spam",
        "description": (
            "SPAM evidente que NO es un cliente: publicidad de servicios (seguidores, SEO, "
            "créditos), estafa o premio, phishing (pide datos, códigos o claves), cadena, oferta "
            "de empleo, mensaje masivo, bot o vendedor de otra empresa, encuesta automática. Deja "
            "de atender este chat sin escalar (el equipo lo ve en «Spam»). NUNCA si pregunta por "
            "inmuebles, precios, visitas o manda el enlace de un inmueble (la API lo rechaza), ni "
            "por un saludo o un mensaje dudoso: ante la duda, responde corto y llévalo a lo "
            "inmobiliario."
        ),
        "parameters": _obj(
            {
                "categoria": {
                    **_S,
                    "description": "'promotion','scam','phishing','chain','job_offer',"
                    "'broadcast','company_bot','survey' u 'other'.",
                },
                "detalle": {
                    **_S,
                    "description": "Para el equipo: qué viste y por qué es spam (1 frase).",
                },
            },
            ["categoria", "detalle"],
        ),
    },
    {
        "name": "sin_respuesta",
        "description": (
            "Este turno NO necesita respuesta: no le escribes nada (sin pausar ni avisar al "
            "equipo; si vuelve a escribir, atiendes normal). Solo si lo pendiente no pide ni "
            "espera nada y tu último mensaje cerró el tema: cierre o agradecimiento sin pregunta, "
            "sticker o emoji de despedida, nada nuevo. NUNCA con una pregunta abierta, pedido, "
            "duda, dato nuevo o queja (también '?' o 'hola?'), si responde a una pregunta tuya "
            "(aunque sea 'sí' u 'ok'), en su primer mensaje, ni si en este turno buscaste, "
            "agendaste, escalaste o enviaste algo. Ante la duda, responde corto."
        ),
        "parameters": _obj(
            {
                "motivo": {
                    **_S,
                    "description": "Para el equipo: por qué no hace falta responder (1 frase).",
                },
            },
            ["motivo"],
        ),
    },
]


def build_tool(allowed: list[str] | None = None) -> types.Tool:
    decls = [d for d in DECLARATIONS if allowed is None or d["name"] in allowed]
    # las extra (menús) solo si la lista del turno las nombra explícitamente.
    decls += [d for d in EXTRA_DECLARATIONS if allowed is not None and d["name"] in allowed]
    return types.Tool(function_declarations=[types.FunctionDeclaration(**d) for d in decls])
