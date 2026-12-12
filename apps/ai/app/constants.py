"""Constantes del servicio de IA (solo variables que se usan).

Antes eran variables de entorno opcionales que ningún servidor definía: límites de contexto del
agente, tamaños del historial, tiempos de la pasarela y del puente. Viven aquí con su valor y su
porqué; cambiarlas es un cambio de código revisado. Las variables que siguen existiendo están en
`app/config.py` y en docs/arquitectura/VARIABLES.md.
"""

# ── Agente ──────────────────────────────────────────────────────────────────────
# Máximo de rondas modelo→tool por turno (las pruebas lo cambian por parámetro de `run_agent`).
MAX_TOOL_ROUNDS = 4
# Límites de contexto para no saturar al modelo (se trunca con "[…]"). BOT_PROMPT_MAX_CHARS es el
# tope del texto que GENERA /generate-bot-prompt; las instrucciones que llegan al agente usan
# EXTRA_INSTRUCTIONS_MAX_CHARS (límite del contrato) y avisan si se recortan.
BOT_PROMPT_MAX_CHARS = 3000
RAG_MAX_CHARS = 2000
# Ventana reciente del historial: tope de mensajes, presupuesto aproximado de tokens y recorte por
# mensaje (lo más nuevo primero; lo que no cabe queda en el resumen y en `consultar_historial`).
HISTORY_MAX_MESSAGES = 40
HISTORY_TOKEN_BUDGET = 4000
HISTORY_MESSAGE_MAX_CHARS = 1500
# Propiedades como máximo en una respuesta.
MAX_PROPERTIES_PER_ANSWER = 3
# Caracteres del resumen acumulado que se incluyen en el prompt (se usa el final).
MEMORY_SUMMARY_MAX_CHARS = 6000

# ── Modelo y plazos del turno (docs/arquitectura/ASISTENTE-CONFIGURABLE.md §10) ──────────
# Cada llamada a Gemini se corta a los 20 s y el turno completo a los 40 s (la API abandona a los
# 50 s): pasado el plazo no se ejecuta ninguna herramienta más (tampoco las que escriben) y se
# devuelve la contingencia. El proveedor puente (solo desarrollo) no tiene plazo.
AGENT_CALL_TIMEOUT_SECONDS = 20.0
AGENT_TURN_DEADLINE_SECONDS = 40.0
# Tope de salida por llamada (incluye el razonamiento) y nivel de razonamiento de Gemini 3.
AGENT_MAX_OUTPUT_TOKENS = 4096
AGENT_THINKING_LEVEL = "low"
# Temperatura: Gemini 3 se degrada con 0 (bucles); rango permitido y escala de «creatividad» 1–5
# del nodo Tono y estilo. Sin configuración se usa la creatividad por defecto (3).
AGENT_TEMPERATURE_MIN = 0.6
AGENT_TEMPERATURE_MAX = 1.0
AGENT_CREATIVITY_TEMPERATURE = {1: 0.6, 2: 0.7, 3: 0.8, 4: 0.9, 5: 1.0}

# ── Asistente configurable por nodos (espejo de packages/contracts/src/assistant/) ─────────────
# Versión del esquema del bloque `assistant_config` que entiende este servicio.
ASSISTANT_SCHEMA_VERSION = 5
# Límites de los textos libres (caracteres). Lo que pase se recorta y se avisa en `warnings`.
# Reglas › instrucciones adicionales (y el `bot_prompt` heredado cuando no llega el bloque).
EXTRA_INSTRUCTIONS_MAX_CHARS = 4000
GREETING_GUIDE_MAX_CHARS = 600
AFTER_HOURS_GUIDE_MAX_CHARS = 300
ESCALATION_GUIDE_MAX_CHARS = 300
SHORT_TEXT_MAX_CHARS = 120  # cada «nunca digas», tema fuera de alcance o pregunta propia
EXAMPLE_TEXT_MAX_CHARS = 300
ASSISTANT_NAME_MAX_CHARS = 40
FREE_TEXT_TOTAL_MAX_CHARS = 8000  # suma de todos los textos libres de la configuración
# Topes de las listas.
MAX_QUALIFICATION_QUESTIONS = 8
MAX_CUSTOM_QUESTIONS = 3
MAX_NEVER_SAY = 20
MAX_OUT_OF_SCOPE = 10
MAX_STYLE_EXAMPLES = 5
MAX_CLOSED_DATES = 31
# Rangos numéricos (los valores fuera de rango se ajustan al borde y se avisa).
MAX_PROPERTIES_RANGE = (1, 5)
RAG_MAX_CHARS_RANGE = (500, 4000)
HISTORY_TOKEN_BUDGET_RANGE = (1000, 32000)
# Profundidad de la memoria (nodo Memoria): presupuesto de tokens y mensajes de la ventana.
# con DeepSeek (1M de contexto, caché de prefijos) la ventana crece: en una charla real 40
# mensajes son ~2.100 tokens (el tope lo ponía el número de mensajes, no los tokens) y una ventana
# que no se desliza en cada turno deja el historial dentro del prefijo cacheado. La API manda sus
# límites en cada turno (`limits`); estos son los de respaldo, iguales a contracts.
MEMORY_DEPTH = {"normal": (12000, 80), "wide": (24000, 120)}
# Tope duro de mensajes de la ventana (aunque la API pida más).
HISTORY_MAX_MESSAGES_CAP = 120

# ── Embeddings ──────────────────────────────────────────────────────────────────
# Modelo de Gemini y dimensión fija (columna vector(1536)). Deben ser los MISMOS en todos los
# entornos que comparten datos (scripts/datos.sh): cambiarlos exige reindexar los documentos RAG.
EMBEDDING_MODEL_GEMINI = "gemini-embedding-001"
EMBEDDING_DIMENSIONS = 1536

# ── Pasarela de la API (bot-gateway) ────────────────────────────────────────────
# Timeout (s) y reintentos (red/5xx, espera 0.5/1/2 s).
GATEWAY_TIMEOUT_SECONDS = 15.0
GATEWAY_RETRIES = 3

# ── Proveedor puente (solo desarrollo) ──────────────────────────────────────────
# Espera máxima de la respuesta que escribe el otro agente (s).
AI_BRIDGE_TIMEOUT_SECONDS = 300.0

# Variables que el servicio leía y ya no: si un `.env` viejo las trae, el arranque lo avisa.
RETIRED_ENV_NAMES = frozenset(
    {
        "MAX_TOOL_ROUNDS",
        "BOT_PROMPT_MAX_CHARS",
        "RAG_MAX_CHARS",
        "HISTORY_MAX_MESSAGES",
        "HISTORY_TOKEN_BUDGET",
        "HISTORY_MESSAGE_MAX_CHARS",
        "MAX_PROPERTIES_PER_ANSWER",
        "MEMORY_SUMMARY_MAX_CHARS",
        "EMBEDDING_MODEL_GEMINI",
        "EMBEDDING_DIMENSIONS",
        "GATEWAY_TIMEOUT_SECONDS",
        "GATEWAY_RETRIES",
        "AI_BRIDGE_TIMEOUT_SECONDS",
    }
)
