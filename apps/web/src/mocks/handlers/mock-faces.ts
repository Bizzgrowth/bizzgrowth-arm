/*
 * Fotos de ejemplo de los mocks: retratos ilustrados autocontenidos (SVG en data URL, sin
 * archivos ni licencias externas) para ver cómo se pintan las fotos reales del equipo en el panel.
 */
const face = (bg: string, skin: string, hair: string, shirt: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="${bg}"/><path d="M14 96c2-22 16-30 34-30s32 8 34 30z" fill="${shirt}"/><rect x="40" y="52" width="16" height="16" rx="6" fill="${skin}"/><ellipse cx="48" cy="40" rx="17" ry="20" fill="${skin}"/><path d="M30 40c-2-18 10-26 20-26s20 8 17 26c-3-9-9-12-19-12s-15 4-18 12z" fill="${hair}"/></svg>`,
  )}`

/** Foto de ejemplo por correo del usuario (los demás quedan con iniciales, como en producción). */
export const MOCK_FACES: Record<string, string> = {
  'admin@demo.co': face('#f3d9c4', '#e0ac85', '#3b2a22', '#2f5d62'),
  'agente@demo.co': face('#d6e4f0', '#c68e66', '#1d1a19', '#8a5a2b'),
  'andres@demo.co': face('#e5dcf0', '#f1c9a5', '#6b4a2f', '#4b3f72'),
}
