import {
  BookOpen,
  FlaskConical,
  Gauge,
  History,
  ListChecks,
  type LucideIcon,
  Mic,
  Workflow,
  Zap,
} from 'lucide-react'
import type { AssistantTab } from './tabs'

/** Nombre, icono y descripción de cada pestaña del módulo (también los usa la paleta). */
export const ASSISTANT_TAB_META: Record<
  AssistantTab,
  { label: string; icon: LucideIcon; description: string; keywords?: string }
> = {
  flow: {
    label: 'Flujo',
    icon: Workflow,
    description: 'Cada paso de la conversación, en un borrador que se publica.',
    keywords: 'nodos pasos reglas saludo instrucciones',
  },
  test: {
    label: 'Probar',
    icon: FlaskConical,
    description: 'Conversa con el borrador antes de publicarlo.',
    keywords: 'prueba chat simular',
  },
  versions: {
    label: 'Versiones',
    icon: History,
    description: 'Historial de publicaciones y vuelta atrás.',
    keywords: 'historial publicar restaurar',
  },
  usage: {
    label: 'Consumo',
    icon: Gauge,
    description: 'Conversaciones y uso de la IA del mes.',
    keywords: 'uso costo tokens mes',
  },
  voice: {
    label: 'Voz',
    icon: Mic,
    description: 'Notas de voz naturales con tu cuenta de ElevenLabs.',
    keywords: 'voz audio nota de voz elevenlabs hablar',
  },
  messages: {
    label: 'Mensajes',
    icon: ListChecks,
    description: 'Menús de opciones que se pulsan y su formato por QR y por la API oficial.',
    keywords: 'menu menús botones lista opciones formato qr api oficial plantillas mensajes',
  },
  knowledge: {
    label: 'Conocimiento',
    icon: BookOpen,
    description: 'Documentos que el Empleado IA consulta para responder.',
    keywords: 'documentos pdf conocimiento rag archivos',
  },
  automations: {
    label: 'Automatizaciones',
    icon: Zap,
    description: 'Recordatorios, seguimientos y tareas que corren solas.',
    keywords: 'recordatorios seguimiento tareas',
  },
}
