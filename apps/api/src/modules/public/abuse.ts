/*
 * Límites anti-abuso de los formularios públicos sin sesión (SEC-49). Desde el
 * único es «Publica con nosotros» (solicitud de inmobiliarias): el «Me interesa», «Solicitar
 * visita» y «Déjanos tus datos» se retiraron porque un robot podía enviarlos con números de
 * terceros y hacer que la línea de WhatsApp escribiera a desconocidos. Los límites van en el
 * mismo almacén del limitador (PostgreSQL compartido entre réplicas en producción) y por IP REAL
 * (`clientIp`; IPv6 agrupado por /64, `lib/ip-bucket.ts`).
 */

/**
 * "Publica con nosotros" (SEC-49): por IP (o /64) por hora y por día, y un tope global por
 * hora para toda la plataforma (cada solicitud guarda una fila y avisa por correo).
 */
export const PARTNER_LIMITS = {
  ipHourly: { capacity: 3, windowSeconds: 3600 },
  ipDaily: { capacity: 10, windowSeconds: 86_400 },
  globalHourly: { capacity: 60, windowSeconds: 3600 },
} as const

/**
 * Cuerpo máximo de los formularios públicos sin sesión (SEC-49): una solicitud real ocupa pocos
 * KB; el límite general de 1 MB era para el panel.
 */
export const PUBLIC_FORM_BODY_BYTES = 32 * 1024
