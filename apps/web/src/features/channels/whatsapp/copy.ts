import type {
  NumberState,
  WhatsappChannelStatus,
  WhatsappOverview,
  WhatsappProvider,
} from '@inmobiliaria/contracts'

/*
 * Textos de Configuración › Canales › WhatsApp (bandejas). Las tres acciones se nombran SIEMPRE
 * igual en botones, menús y confirmaciones: Conectar · Desvincular · Borrar.
 */

/** Nombre corto de cada vía (cómo está conectado el número). */
export const ROUTE_LABEL: Record<WhatsappProvider, string> = {
  evolution: 'Código QR',
  meta: 'API oficial de Meta',
  twilio: 'Twilio',
}

export const ROUTE_HINT: Record<WhatsappProvider, string> = {
  evolution: 'WhatsApp del celular vinculado como dispositivo',
  meta: 'WhatsApp Business Cloud API',
  twilio: 'Conexión heredada por Twilio',
}

type Tone = 'success' | 'warning' | 'secondary' | 'destructive'

export const ROUTE_STATUS: Record<WhatsappChannelStatus, { label: string; tone: Tone }> = {
  connected: { label: 'Conectada', tone: 'success' },
  connecting: { label: 'Esperando escaneo', tone: 'warning' },
  disconnected: { label: 'Desvinculada', tone: 'secondary' },
  error: { label: 'Con error', tone: 'destructive' },
}

export const NUMBER_STATE: Record<NumberState, { label: string; tone: Tone }> = {
  pending: { label: 'Sin vincular', tone: 'warning' },
  connected: { label: 'Atendiendo', tone: 'success' },
  disconnected: { label: 'Sin conexión', tone: 'secondary' },
  archived: { label: 'Archivada', tone: 'secondary' },
}

export const QUALITY_LABEL: Record<string, { label: string; tone: Tone }> = {
  GREEN: { label: 'Calidad alta', tone: 'success' },
  YELLOW: { label: 'Calidad media', tone: 'warning' },
  RED: { label: 'Calidad baja', tone: 'destructive' },
}

/** Uso del límite de números ("1 de 2 números"). */
export function usageLabel(o: Pick<WhatsappOverview, 'numbersUsed' | 'numbersLimit'>) {
  return `${o.numbersUsed} de ${o.numbersLimit} ${o.numbersLimit === 1 ? 'número' : 'números'}`
}

/** Límite alcanzado: claro y SIN precios (el límite lo fija la plataforma según el plan). */
export const PLAN_LIMIT_TITLE = 'Llegaste al máximo de números de tu cuenta'
export function planLimitText(limit: number) {
  return `Tu inmobiliaria puede tener ${limit} ${limit === 1 ? 'número' : 'números'} de WhatsApp a la vez. Conectar más números depende de tu plan: escríbenos y lo ampliamos. Mientras tanto puedes reconectar o cambiar la vía de los que ya tienes.`
}

export const UNLINK_COPY = {
  title: (name: string) => `¿Desvincular "${name}"?`,
  evolution:
    'Se cierra la sesión de WhatsApp en el celular (desaparece de "Dispositivos vinculados") y el Empleado IA deja de responder por esta vía.',
  meta: 'El número deja de recibir y enviar mensajes por la API de Meta hasta que lo vuelvas a conectar. Tu cuenta de Meta no cambia.',
  twilio: 'El número deja de recibir y enviar mensajes por Twilio hasta que lo vuelvas a conectar.',
  keeps:
    'Las conversaciones, los clientes y el historial se conservan. Puedes volver a conectar el MISMO número cuando quieras y todo sigue donde estaba.',
  confirm: 'Desvincular',
}

/** La línea por QR envía pero no recibe; reiniciarla no bastó. */
export const RELINK_COPY = {
  title: '¿Volver a vincular el código QR?',
  body: 'Esta línea envía pero no recibe. Se cierra su sesión actual y aparece un código QR nuevo: escanéalo con el WhatsApp del celular de la línea (Ajustes › Dispositivos vinculados).',
  confirm: 'Cerrar sesión y mostrar QR',
}

/** «14:05» (hoy) o «28 nov, 23:07». */
export function receptionSince(iso: string, now = new Date()): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (d.toDateString() === now.toDateString()) return time
  const day = d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }).replace('.', '')
  return `${day}, ${time}`
}

export const DELETE_ROUTE_COPY = {
  title: (via: string) => `¿Borrar la vía "${via}"?`,
  body: 'Se cierra la sesión y se elimina esta conexión (también en el proveedor). Para volver a usarla tendrás que conectarla desde cero.',
  keeps:
    'La bandeja, sus conversaciones y sus clientes NO se borran: los mensajes quedan, solo pierden la marca de la vía.',
  confirm: 'Borrar vía',
}

export const DELETE_NUMBER_COPY = {
  title: (name: string) => `¿Borrar la bandeja "${name}"?`,
  body: 'El número deja de atender a tus clientes y se eliminan todas sus vías (QR y Meta).',
  archive:
    'Si la bandeja ya tuvo un número o conversaciones, NO se borra: se ARCHIVA. Sale de tu lista, deja de contar en tu límite y sus conversaciones, clientes e historial se conservan. Si vuelves a conectar ese número, se reactiva con todo.',
  never: 'Solo se borra del todo si nunca llegó a conectarse.',
  ack: 'Entiendo que este número deja de atender a los clientes.',
  confirm: 'Borrar bandeja',
}

/** Pasos en el celular para escanear el QR (Android e iPhone). */
export const QR_STEPS = [
  'Abre WhatsApp (o WhatsApp Business) en el celular del número que vas a conectar.',
  'Android: toca ⋮ › Dispositivos vinculados. iPhone: Configuración › Dispositivos vinculados.',
  'Toca «Vincular un dispositivo» y apunta la cámara a este código.',
  'Deja el celular con internet: la conexión sigue aunque cierres esta ventana.',
] as const

export const PAIRING_STEPS = [
  'Abre WhatsApp en el celular › Dispositivos vinculados › Vincular un dispositivo.',
  'Toca «Vincular con el número de teléfono» y escribe este código.',
] as const

export const NOT_CONFIGURED_QR =
  'La conexión por código QR todavía no está activa en el servidor. Pide al administrador de la plataforma que la active.'
