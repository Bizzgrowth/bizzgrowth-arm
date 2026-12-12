import { useEffect } from 'react'

/*
 * Aviso en la pestaña del navegador (como WhatsApp Web: en todo el panel): con
 * chats sin leer el título lleva «(N) » delante y el ícono un círculo rojo con el número («99+»
 * desde 100). Cada pantalla pone su título al navegar: un observador del `<head>` vuelve a poner
 * el número. Sin chats sin leer, o al cerrar sesión (se desmonta el panel), todo vuelve a como
 * estaba. El ícono se dibuja en un
 * canvas a partir de `/favicon-48.png` (si el navegador no tiene canvas, solo cambia el título).
 * Un solo `<link id="inmo-tab-badge">` manda sobre los íconos originales (apartados) y alterna
 * entre el aviso y el ícono normal.
 */

const PREFIX = /^\(\d+\+?\) /
const BADGE_ID = 'inmo-tab-badge'

const label = (n: number) => (n > 99 ? '99+' : String(n))

export function setTitleCount(n: number) {
  const base = document.title.replace(PREFIX, '')
  document.title = n > 0 ? `(${label(n)}) ${base}` : base
}

/** Íconos originales del documento (se apartan la primera vez que hay aviso). */
function originalIcons(): HTMLLinkElement[] {
  return [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')].filter(
    (l) => l.id !== BADGE_ID,
  )
}

/**
 * Sin pendientes: Chrome NO repinta el ícono si solo se quita el `<link>` del aviso (se quedaba
 * el círculo rojo aunque el conteo ya fuera 0). El mismo `<link>` pasa a apuntar al ícono
 * original con un `href` nuevo, que sí obliga a repintarlo.
 */
/** Turno del último cambio: un dibujo asíncrono viejo no pisa un cambio más nuevo. */
let turn = 0

function clearFavicon() {
  turn += 1
  const link = document.getElementById(BADGE_ID) as HTMLLinkElement | null
  if (!link) return
  link.type = 'image/svg+xml'
  link.href = `/favicon.svg?v=${Date.now()}`
}

let base: HTMLImageElement | null = null
function baseIcon(): Promise<HTMLImageElement> {
  if (base?.complete && base.naturalWidth) return Promise.resolve(base)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      base = img
      resolve(img)
    }
    img.onerror = reject
    img.src = '/favicon-48.png'
  })
}

async function drawFavicon(n: number) {
  const mine = ++turn
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  try {
    ctx.drawImage(await baseIcon(), 0, 0, 64, 64)
  } catch {
    // Sin el ícono base: solo el círculo.
  }
  // Mientras cargaba el ícono base llegó otro cambio (p. ej. ya se leyó todo): no se pinta.
  if (mine !== turn) return
  const text = label(n)
  const r = text.length > 2 ? 22 : 18
  ctx.fillStyle = '#dc2626'
  ctx.beginPath()
  ctx.arc(64 - r, 64 - r, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold ${text.length > 2 ? 20 : 26}px system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 64 - r, 64 - r + 1)
  let link = document.getElementById(BADGE_ID) as HTMLLinkElement | null
  if (!link) {
    link = document.createElement('link')
    link.id = BADGE_ID
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.type = 'image/png'
  // Los demás íconos se apartan (el navegador elegiría el SVG original por encima del aviso).
  for (const l of originalIcons()) {
    if (!l.dataset.inmoRel) {
      l.dataset.inmoRel = l.rel
      l.rel = 'inmo-icon-hidden'
    }
  }
  link.href = canvas.toDataURL('image/png')
}

export function useTabBadge(unread: number | undefined) {
  const n = unread ?? 0
  useEffect(() => {
    setTitleCount(n)
    if (n > 0) void drawFavicon(n)
    else clearFavicon()
  }, [n])
  // Al navegar, la otra pantalla pone su título y se perdía el número: se vuelve a poner.
  useEffect(() => {
    if (n === 0 || typeof MutationObserver === 'undefined') return
    const prefix = `(${label(n)}) `
    const observer = new MutationObserver(() => {
      if (!document.title.startsWith(prefix)) setTitleCount(n)
    })
    observer.observe(document.head, { subtree: true, childList: true, characterData: true })
    return () => observer.disconnect()
  }, [n])
  // Al desmontar el panel (cerrar sesión): título e ícono normales.
  useEffect(
    () => () => {
      setTitleCount(0)
      clearFavicon()
    },
    [],
  )
}
