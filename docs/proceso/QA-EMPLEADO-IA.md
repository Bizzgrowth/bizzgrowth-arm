# QA del Empleado IA con IA real

> **En corto:** dos bancos de escenarios que prueban al Empleado IA y al copiloto del equipo con un modelo real: el de la API (`apps/api/tests/qa/`, pipeline completo) y el del servicio de IA (`apps/ai/evals/`, agente contra una pasarela simulada). Ninguno forma parte de la GATE: gastan saldo del proveedor y su resultado varía entre corridas.
> **Diagrama:** [flujo del Empleado IA](../diagramas/flujo-empleado-ia.md)

Objetivo: comprobar que se comporta como un empleado y no como un bot: natural, vendedor, una sola respuesta a varios mensajes seguidos, nunca callado, escala solo cuando corresponde, no inventa datos y no revela información de otros clientes ni de propietarios.

## 1. Banco de la API (`apps/api/tests/qa/`)

### Qué prueba

- **Pipeline real:** la app completa con una base de prueba, la cola en tiempo real, la ventana de espera de mensajes seguidos, el aviso de privacidad, el antiabuso, el filtro de salida, los menús y el copiloto.
- **Servicio de IA real** (`apps/ai`): lo levanta el `global-setup` y lo detiene por su PID; la pasarela del asistente se sirve por HTTP para que la IA busque propiedades, consulte cupos y agende de verdad. Lo único simulado es el proveedor de WhatsApp (registra lo que enviaría) y el correo.
- **Tiempos reales:** ráfagas con 1,5 a 3 s entre mensajes y clientes que «leen y escriben» antes de contestar (`QA_PENSAR=0` lo apaga).
- **Datos** (`tests/qa/support/`): una inmobiliaria con apartamentos activos y uno vendido, dos propietarios (uno exige aprobar visitas), agenda del asesor, clientes con cita y una inyección de instrucciones a propósito en una descripción.

### Escenarios

En `tests/qa/escenarios/`, en tres partes que corre `tests/qa/empleado-ia.qa.ts`:

| Parte (`QA_GRUPO`) | Archivos | Cubre |
|---|---|---|
| `clientes` | `clientes-basico`, `-avanzado`, `-ventas`, `-agenda` | saludo, mensajes seguidos, precio, fotos, ubicación, lo que no existe, venta, agendar y reprogramar |
| `spam` | `spam` | remitentes que no son clientes (se marcan sin escalar) y clientes que parecen spam (nunca se marcan) |
| `copiloto` | `copiloto-consultas`, `-cambios`, `-paridad`, `-periodos`, `-config`, `-imagenes` | consultas, cambios con confirmación, permisos por rol, periodos y configuración; los de imágenes generan imágenes reales y solo corren con `QA_IMAGES=1` |

Los escenarios de clientes llevan ids `A..` y los del copiloto `B..`. Los marcados `critico` se repiten varias veces para medir la variabilidad del modelo.

### Cómo correrlo

Requisitos: PostgreSQL de desarrollo arriba, `cd apps/ai && uv sync` y la clave del proveedor en `apps/ai/.env` (ignorado por git).

```bash
cd apps/api && TEST_DATABASE_NAME=inmobiliaria_<tuyo>_test npm run qa:empleado
```

Corre `vitest run --config vitest.qa.config.ts` (solo `tests/qa/**/*.qa.ts`) con un solo trabajador. Variables: `QA_SOLO=A01,B03` (solo esos escenarios), `QA_GRUPO=clientes|spam|copiloto`, `QA_REPETICIONES` (por escenario crítico, 3 por omisión), `QA_MODELO`, `QA_CONCURRENCIA` (4), `QA_PENSAR=0`, `QA_IMAGES=1` (escenarios con imágenes, con costo), `QA_PUERTO_IA` / `QA_PUERTO_API` y `QA_RUN_ID` (nombre de la corrida; por omisión fecha y hora).

### Cómo leer la salida

Todo queda en `.cache/qa/` (ignorado por git): `<corrida>.jsonl` (una línea por corrida de escenario: comprobaciones, conversación con la hora de cada envío, llamadas a la IA con tokens y herramientas, y los pasos del pipeline que no fueron `ok`), `<corrida>.md` (resumen comparable: cumple / no cumple / no aplica, y cada conversación) y `servicio-ia-<corrida>.log`. Un escenario que no cumple su criterio hace fallar la prueba; para saber si el fallo es del modelo o del pipeline, mira los `pasos` y las llamadas a la IA. En toda corrida hay además comprobaciones generales: sin anotaciones internas en el texto al cliente, sin «[dato privado]» y sin preguntas de cierre duplicadas.

### Cómo agregar un escenario

1. Elige el archivo de `tests/qa/escenarios/` de su tema (o crea uno y súmalo a la lista de `empleado-ia.qa.ts`).
2. Agrega un objeto `Escenario` (`tests/qa/support/escenario.ts`) con `id` nuevo, `parte`, `titulo`, un `criterio` y `run(ctx)`: `cliente()` crea un cliente nuevo, `escribe(...)` envía y `espera()` devuelve lo que respondió, `persona({ nombre, canEdit, ... })` crea una persona autorizada del copiloto; `ok(condición, descripción)` registra cada comprobación (no uses `expect` suelto); reutiliza `escenarios/comun.ts`. `critico: true` lo repite `QA_REPETICIONES` veces; `noAplica` lo salta con un motivo.
3. Córrelo solo: `QA_SOLO=<id> QA_REPETICIONES=1 npm run qa:empleado`. Comprueba el comportamiento (qué se envió, qué quedó en la base), no el texto exacto del modelo.

## 2. Evaluaciones del servicio de IA (`apps/ai/evals/`)

Batería del agente contra una pasarela simulada en memoria (`evals/pasarela*.py`), sin API ni base de datos. Los escenarios son YAML en `evals/escenarios/` (cliente, turnos con respuesta guionada para el modo `guion`, `espera` de herramientas y acciones, y `final` con el estado esperado; datos base en `_comun/`). Más detalle en `apps/ai/README.md`.

```bash
cd apps/ai
uv run python -m evals                          # modo guion (sin modelo): lo que corre en la GATE
uv run python -m evals --listar                 # escenarios disponibles
uv run python -m evals --escenario <id> --detalle
uv run python -m evals --etiqueta inyeccion --json /ruta/evals.json
uv run python -m evals --modo gemini --modelo <modelo> [--sin-calificador]    # modelo real (GOOGLE_API_KEY)
uv run python -m evals --modo deepseek          # DEEPSEEK_API_KEY o apps/ai/.env
```

`guion` valida el motor, las reglas y las herramientas con respuestas fijas; `gemini` y `deepseek` usan el modelo real y un calificador de IA para las reglas de criterio libre. Salida: texto con las fallas y, con `--json`, el informe completo; código 0 sin fallas, 1 con fallas, 2 por uso inválido. Para agregar un escenario, copia un YAML, cambia `id`, `turnos` y lo esperado, y valídalo primero en modo `guion`.

## 3. Límites

- El proveedor de WhatsApp es simulado: no prueba la entrega real ni los botones de Meta.
- Las fotos del copiloto usan bytes mínimos y la hora es la real (algunas escalaciones cambian fuera de horario).
- Los resultados de IA real varían entre corridas; compara varias repeticiones antes de concluir.
