# multimodal

Entender lo que mandan los clientes: transcripción de notas de voz, descripción de imágenes
y resumen de documentos con la cadena de proveedores y respaldo (`understanding.py`, prompts en
`media_prompts.py`; contrato en `docs/api/ai-service.md` §A.3–A.4a). las notas de voz van
primero a la transcripción propia del servidor (`own_stt.py` → servicio `apps/stt`) y DeepSeek
(`deepseek-flash`) también describe imágenes. Extracción de propiedades,
moderación y generación de `bot_prompt` (`utility.py`); prompts reutilizados del legado en `prompt_texts.py`; `fake.py` para el modo
simulado. Los embeddings viven en `app/embeddings.py` y el chunking en `app/chunking.py`.
