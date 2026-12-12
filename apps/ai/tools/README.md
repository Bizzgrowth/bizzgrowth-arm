# tools

Herramientas del agente. `gateway.py` es el cliente httpx del bot-gateway de la API (Bearer +
`X-Tenant-Id`, 3 reintentos 0.5/1/2 s solo en red/5xx, conserva el cuerpo de los 4xx). `runtime/` (paquete)
implementa las tools; `declarations.py` las declara para Gemini. Este servicio nunca accede a la base
ni a WhatsApp.
