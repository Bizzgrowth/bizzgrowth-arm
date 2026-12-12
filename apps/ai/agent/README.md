# agent

Motor del agente conversacional sobre `google-genai` con bucle manual de tools (sin ADK ni sesiones en
memoria): `engine/` (paquete: bucle y reintentos forzados en `__init__`/`loop`, contexto en `context`), `prompts.py`, `filters.py` (filtro de
código/errores técnicos), `replies.py` (límite de 3 propiedades, detección de las mostradas) y
`fake.py` (modo simulado). Sin estado: todo llega en `POST /agent/run`.
