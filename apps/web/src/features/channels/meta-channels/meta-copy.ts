import type { MessagingChannel } from '@inmobiliaria/contracts'

export type MetaType = 'instagram' | 'messenger'

export const STATUS: Record<
  MessagingChannel['status'],
  { label: string; variant: 'success' | 'warning' | 'secondary' | 'destructive' }
> = {
  connected: { label: 'Conectado', variant: 'success' },
  connecting: { label: 'Conectando', variant: 'warning' },
  disconnected: { label: 'Desconectado', variant: 'secondary' },
  error: { label: 'Con error', variant: 'destructive' },
}

export const COPY: Record<MetaType, { title: string; description: string; needs: string[] }> = {
  instagram: {
    title: 'Instagram Direct',
    description:
      'El Empleado IA responde los mensajes directos de tu cuenta profesional de Instagram.',
    needs: [
      'Cuenta profesional (empresa o creador) con "Permitir acceso a los mensajes" activado.',
      'App de Meta con el producto Instagram y el permiso instagram_business_manage_messages.',
    ],
  },
  messenger: {
    title: 'Facebook Messenger',
    description: 'El Empleado IA responde los mensajes de tu página de Facebook.',
    needs: [
      'Página de Facebook y app de Meta con el permiso pages_messaging (token de la página).',
    ],
  },
}
