"""Batería de evaluaciones reproducible del asistente de WhatsApp.

Corre el motor REAL del agente (`agent.engine.run_agent`) contra una pasarela simulada en
memoria (`evals.pasarela`) que implementa el contrato del bot-gateway sobre el inventario del
escenario. Tres modos de modelo: `guion` (determinista, en pytest y la GATE), `puente`
(`agent.bridge.BridgeLLM`, otro agente responde) y `gemini` (necesita clave).
Uso: `uv run python -m evals --help` (ver apps/ai/README.md, sección Evaluaciones).
"""
