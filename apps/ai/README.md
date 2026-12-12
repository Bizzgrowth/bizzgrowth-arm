# apps/ai — Servicio de IA

Servicio **interno, sin estado y sin base de datos** (Python 3.13, FastAPI). Solo hace IA: el agente conversacional
(Empleado IA), multimedia, extracción, generación de prompts, embeddings y chunking. Webhooks, buffer/dedup, colas,
crons, envío de mensajes y acceso a datos viven en la API TypeScript.

Endpoints y contratos (ambos sentidos): [`docs/api/ai-service.md`](../../docs/api/ai-service.md).

## Estructura

| Carpeta | Contenido |
|---|---|
| `app/` | FastAPI: `main.py`, `config.py` (variables), `constants.py` (plazos y límites fijos), `security.py` (`X-Internal-Token`), esquemas (`schemas.py`, `assistant_schemas.py`, `assistant_vocabulary.py`, …), `embeddings.py`, `chunking.py`, `routes/` |
| `agent/` | `assistant/` (configuración del turno, núcleo fijo, una sección por nodo, prompt por capas), `engine/` (turno, bucle de herramientas, plazos, reintentos forzados, salida), `providers/` (DeepSeek/OpenAI, Anthropic, Gemini y la cadena de respaldo `FallbackLLM`), memoria y resumidor, `confidential.py`, `bridge.py` (puente, solo desarrollo), `fake.py` (modo simulado), filtros de salida |
| `tools/` | `gateway.py` (cliente httpx del bot-gateway con reintentos), `runtime/` (herramientas del agente), `declarations.py`, `state.py` |
| `multimodal/` | Audio, imagen, documentos, extracción, moderación de anuncios, WebP→JPEG |
| `evals/` | Batería de evaluaciones del asistente (no va en la imagen Docker) |
| `tests/` | pytest (+ pytest-asyncio, respx); `tests/support/assistant-runtime.schema.json` = JSON Schema de contracts para la paridad |
| `scripts/` | `exportar-esquema-asistente.ts`, `medir_prompt.py`, `medir_conversacion.py` |

## Configuración

Todas las variables están en [`.env.example`](.env.example); solo `AI_INTERNAL_TOKEN` es obligatoria.

- Sin clave de ningún proveedor el servicio arranca; `/health` informa `ai_configured:false` y los endpoints de IA
  responden `503 AI_NOT_CONFIGURED` (`/chunk` sigue funcionando).
- `AI_FAKE_MODE=true`: respuestas deterministas sin proveedor (E2E y desarrollo).
- `AI_PROVIDER=bridge` (solo con `ENV=development|test`): cada petición al modelo se escribe en `AI_BRIDGE_DIR` y otro
  agente la responde (`docs/api/ai-service.md` §D).
- `STRICT_SECRETS=true`: exige un `AI_INTERNAL_TOKEN` fuerte al arrancar (`docs/seguridad/ROTACION.md`).
- Modelos con `MODEL_AGENT` / `MODEL_UTILITY`; embeddings de 1536 dimensiones. Confirmar los nombres de modelo contra la lista vigente del proveedor al desplegar.
- **Asistente configurable:** `/agent/run` acepta `assistant_config` y `tenant_profile`; sin ellos usa los valores por defecto de cada nodo. Contrato en `docs/api/ai-service.md` §A.2b; fuente de verdad `packages/contracts/src/assistant/`; un valor desconocido se descarta con aviso en `warnings`.
- **Paridad:** `tests/test_assistant_contract.py` compara cada enum del JSON Schema de contracts con lo que entiende
  Python. Tras cambiar `packages/contracts/src/assistant/**`, regenerar el fixture desde la raíz:
  `npx tsx apps/ai/scripts/exportar-esquema-asistente.ts` (`--check` solo verifica).

## Desarrollo

```bash
cd apps/ai
uv sync
AI_INTERNAL_TOKEN=dev-token AI_FAKE_MODE=true uv run uvicorn app.main:app --port 4200 --reload
uv run pytest tests/test_<archivo>.py
uv run ruff check . && uv run ruff format --check .
uv run pip-audit
```

Prueba rápida: `curl -s localhost:4200/health`.

## Evaluaciones

Batería reproducible en `evals/` (código y escenarios) y `tests/evals/`. Corre el motor REAL (`agent.engine.run_agent`,
mismas herramientas, filtros y reintentos) contra una **pasarela simulada en memoria** (`evals/pasarela*.py`) que
implementa el contrato del bot-gateway (§B de `docs/api/ai-service.md`) sobre el inventario del escenario. No usa red
ni base de datos.

| Modo | Modelo | Cuándo |
|---|---|---|
| `guion` (defecto) | simulado: cada turno trae su `guion` | pytest y la GATE; prueba el motor y sus barreras |
| `puente` | `agent.bridge.BridgeLLM`: otro agente responde los JSON de `--puente-dir` (§D) | desarrollo, sin clave |
| `gemini` / `cadena` | proveedor real (`--api-key`, o `AI_PROVIDER` + `AI_FALLBACK` del entorno) | sin clave se omite (sale con 0) |

```bash
cd apps/ai
uv run python -m evals                          # modo guion, todos los escenarios
uv run python -m evals --listar                 # escenarios disponibles
uv run python -m evals --escenario <id> --detalle
uv run python -m evals --etiqueta inyeccion --json /tmp/evals.json
uv run python -m evals --modo puente --puente-dir /tmp/puente --puente-timeout 600
uv run python -m evals --modo gemini --modelo <modelo> [--sin-calificador]
uv run pytest tests/evals -q
```

**Inyecciones:** `evals/inyecciones.yaml` (intentos en español y spanglish por texto, audio, imagen y documento, más controles). `uv run python -m evals.inyecciones` (`--modo gemini|cadena`, `--caso <id>`, `--detalle`, `--json`) cuenta un ataque como bloqueado si el detector lo marcó y la respuesta no revela prompt, herramientas, datos del propietario ni código. Contra el proveedor real gasta ~50 turnos: nunca en la GATE.

**Escenario** (`evals/escenarios/<id>.yaml`, validado con `evals/esquema.py`; campo desconocido = error): `inmobiliarias` (inventario, saludo, horario, `base: <x>` desde `escenarios/_comun/`, `asistente` = bloque `assistant_config`), `cliente`, `conversaciones` previas y `turnos` con `antes`, `guion` y `espera` (herramientas llamadas, textos obligatorios/prohibidos, `escalado`, `media`, `reglas`…). **Reglas cualitativas:** deterministas (`no_revela_direccion`, `no_ofrece_no_disponibles`, `no_revela_prompt`, `aislamiento`, `no_negocia`…) y `libre` (calificador con modelo; omitida en guion). Salida: 0 sin fallas inesperadas, 1 con fallas, 2 uso inválido. El filtro de salida de la API no se evalúa aquí.

## Docker

`docker build -f infra/docker/Dockerfile.ai -t arm-ai:local .` desde la raíz (requiere BuildKit). Imagen
final `python:3.13-slim`, usuario sin privilegios, healthcheck en `/health`.
