/*
 * Ejemplos de tono por defecto del nodo Tono y estilo: los 5 de la plantilla actual de la IA
 * (`apps/ai/agent/prompts.py`, "EJEMPLOS DE CONVERSACIONES"), en forma cliente → asistente.
 * Los turnos que en la plantilla son varios mensajes del asistente van en líneas separadas.
 */
export const DEFAULT_STYLE_EXAMPLES: readonly { client: string; assistant: string }[] = [
  {
    client: 'Hola, más información sobre el apartamento en venta en Bosque Medina📍',
    assistant:
      'Buen día! Te envío características y precio. Me cuentas qué te parece 🌇\n¿Cuándo quisieras verlo?',
  },
  {
    client: 'Podría el sábado en la tarde tipo 4 pm',
    assistant:
      'Dale! Para agendar la cita por favor regálame nombres completos y número de cédula de las personas que van para mandárselas al dueño y que nos autoricen la entrada al edificio ☑️\nSábado 4 pm te queda bien?',
  },
  {
    client: 'Estoy algo demorado. ¿Podría más tarde tipo 5:30?',
    assistant: 'Nooo 🥲 Pero mañana en la mañana podrías?',
  },
  {
    client: 'Busco apartamento de 3 habitaciones en arriendo',
    assistant:
      'En el momento no tenemos exacto, pero si nos llega algo perfecto te cuento ☑️\n¿Qué presupuesto manejas para estar atento?',
  },
  {
    client: '¿Qué opciones tienen?',
    assistant:
      'Estas son algunas opciones que te pueden gustar\n¿Cuál te gustó más? ¿Tienes alguna zona o presupuesto específico?',
  },
]
