import { fitFontSize, REEL, type ReelTexts, timeline, videoKbps, wrapText } from './plan'

/*
 * Comando de ffmpeg del video para estados / reels (PURO: se prueba sin ffmpeg).
 *
 *   fotos (p0…p7, demuxer forzado) → cubrir 9:16 al doble de tamaño → zoompan (acercar, alejar o
 *   recorrer, alternados; el doble de resolución evita el temblor del redondeo) → fundidos (xfade)
 *   → degradado oscuro abajo para leer → logo en una placa blanca → textos (textfile, fuentes
 *   Plus Jakarta Sans) con entrada suave → fundido de entrada y salida → H.264 High 4.0 yuv420p +
 *   AAC en silencio, `+faststart`, tasa acotada para < 16 MB.
 */

export interface ReelFonts {
  /** Nombres RELATIVOS en la carpeta del trabajo. */
  bold: string
  semibold: string
  extrabold: string
}

export interface ReelSpec {
  /** Demuxer forzado de cada foto (p0, p1… en la carpeta del trabajo). */
  photos: string[]
  /** Hay `logo` (PNG/JPEG/WebP) en la carpeta del trabajo, con su demuxer. */
  logo: string | null
  seconds: number
  texts: ReelTexts
  /** null = sin textos (ffmpeg sin `drawtext` o sin fuentes): solo fotos y logo. */
  fonts: ReelFonts | null
  preset: string
  crf: number
  threads: number
  /** 1 = tasa normal; < 1 = segundo intento si el archivo pasó del tope. */
  rateFactor?: number
}

export interface ReelCommand {
  args: string[]
  /** Archivos de texto a escribir en la carpeta del trabajo antes de correr ffmpeg. */
  textFiles: { name: string; content: string }[]
}

const W = REEL.width
const H = REEL.height
const GOLD = '0xF2C14E'
const NAVY = '0x14213D'

/** Movimiento de la foto `i` (zoompan sobre la foto al doble de tamaño). */
export function motion(i: number, frames: number): string {
  const zmax = 1.12
  const p = `on/${frames}`
  const center = `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
  switch (i % 3) {
    case 0:
      return `z='1+${(zmax - 1).toFixed(2)}*${p}':${center}`
    case 1:
      return `z='${zmax}-${(zmax - 1).toFixed(2)}*${p}':${center}`
    default:
      // Recorrido lateral con un acercamiento fijo (de izquierda a derecha).
      return `z='${zmax}':x='(iw-iw/zoom)*${p}':y='ih/2-(ih/zoom/2)'`
  }
}

interface Text {
  name: string
  content: string
  font: keyof ReelFonts
  size: number
  color: string
  x: string
  y: number
  /** Segundo en que aparece (entrada suave de 0,5 s). */
  from: number
  until?: number
  box?: string
}

/** Textos y sus posiciones (de abajo hacia arriba, dentro del margen seguro de WhatsApp). */
export function layout(texts: ReelTexts, seconds: number): { items: Text[]; scrimTop: number } {
  const items: Text[] = []
  const left = String(REEL.side)
  const width = W - 2 * REEL.side
  let y = H - REEL.safeBottom
  const push = (t: Omit<Text, 'name'>) => items.push({ ...t, name: `t${items.length}.txt` })
  if (texts.facts) {
    const size = fitFontSize(texts.facts, 40, 30, width)
    y -= size + 4
    push({
      content: texts.facts,
      font: 'semibold',
      size,
      color: 'white@0.92',
      x: left,
      y,
      from: 0.8,
    })
    y -= 22
  }
  if (texts.zone) {
    const size = fitFontSize(texts.zone, 46, 32, width)
    y -= size + 2
    push({ content: texts.zone, font: 'semibold', size, color: 'white', x: left, y, from: 0.7 })
    y -= 24
  }
  if (texts.price) {
    const size = fitFontSize(texts.price, 104, 60, width)
    y -= size
    push({ content: texts.price, font: 'extrabold', size, color: 'white', x: left, y, from: 0.5 })
    y -= 26
  }
  const title = wrapText(texts.title, 26, 2)
  for (const line of [...title].reverse()) {
    y -= 58
    push({ content: line, font: 'bold', size: 56, color: 'white', x: left, y, from: 0.35 })
    y -= 12
  }
  if (texts.kicker) {
    const kicker = texts.kicker.toUpperCase()
    const size = fitFontSize(kicker, 34, 26, width)
    y -= size + 10
    push({ content: kicker, font: 'bold', size, color: GOLD, x: left, y, from: 0.3 })
  }
  const scrimTop = Math.round(Math.max(H * 0.35, y - 480))
  const ctaAt = Math.max(seconds - REEL.ctaSeconds, seconds / 2)
  if (texts.highlight) {
    push({
      content: texts.highlight,
      font: 'extrabold',
      size: fitFontSize(texts.highlight, 46, 30, width - 44),
      color: NAVY,
      x: left,
      y: REEL.safeTop + 190,
      from: 0.6,
      until: ctaAt,
      box: `box=1:boxcolor=${GOLD}@0.96:boxborderw=22`,
    })
  }
  if (texts.cta) {
    push({
      content: texts.cta,
      font: 'bold',
      size: fitFontSize(texts.cta, 48, 30, width - 56),
      color: NAVY,
      x: '(w-text_w)/2',
      y: Math.round(H * 0.42),
      from: ctaAt,
      box: 'box=1:boxcolor=white@0.95:boxborderw=28',
    })
  }
  return { items, scrimTop }
}

function drawtext(t: Text, fonts: ReelFonts): string {
  const fadeIn = `alpha='min(1,max(0,(t-${t.from})/0.5))'`
  const enable = t.until !== undefined ? `:enable='lt(t,${t.until})'` : ''
  return (
    [
      `drawtext=fontfile=${fonts[t.font]}`,
      `textfile=${t.name}`,
      'expansion=none',
      `fontsize=${t.size}`,
      `fontcolor=${t.color}`,
      `x=${t.x}`,
      `y=${t.y}`,
      t.box ?? 'shadowcolor=black@0.55:shadowx=0:shadowy=3',
      fadeIn,
    ].join(':') + enable
  )
}

/** Argumentos de ffmpeg (sin `ffmpeg`) y los textos a escribir. Salida: `out.mp4`. */
export function reelCommand(spec: ReelSpec): ReelCommand {
  const n = spec.photos.length
  const tl = timeline(n, spec.seconds)
  const inputs: string[] = []
  for (const [i, demuxer] of spec.photos.entries()) inputs.push('-f', demuxer, '-i', `p${i}`)
  if (spec.logo) inputs.push('-f', spec.logo, '-i', 'logo')

  // Audio en silencio como FUENTE del filtro (la imagen `media` compila ffmpeg sin avdevice: no
  // existe la entrada `-f lavfi`).
  const graph: string[] = [
    `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=duration=${spec.seconds}[aud]`,
  ]
  for (let i = 0; i < n; i++) {
    graph.push(
      // `out_range=tv`: un JPEG trae rango completo; el video va en rango limitado (estándar).
      `[${i}:v]scale=${2 * W}:${2 * H}:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv,` +
        `crop=${2 * W}:${2 * H},zoompan=${motion(i, tl.frames)}:d=${tl.frames}:s=${W}x${H}:fps=${REEL.fps},` +
        `setsar=1,format=yuv420p[v${i}]`,
    )
  }
  let last = 'v0'
  for (let i = 1; i < n; i++) {
    graph.push(
      `[${last}][v${i}]xfade=transition=fade:duration=${tl.fade}:offset=${tl.offsets[i - 1]}[x${i}]`,
    )
    last = `x${i}`
  }
  const { items, scrimTop } = layout(spec.texts, spec.seconds)
  // Degradado continuo (transparente arriba → ≈ 75 % de negro abajo, curva suave) para leer los
  // textos sobre cualquier foto: UN cuadro de 4×256 con el alfa calculado (`geq`, determinista;
  // la fuente `gradients` cambia entre ejecuciones) estirado al ancho; `overlay` lo repite.
  const scrimH = H - scrimTop
  graph.push(
    `color=c=black:s=4x256:r=${REEL.fps}:d=1,format=rgba,geq=r=0:g=0:b=0:a=205*(Y/(H-1))^0.75,` +
      `trim=end_frame=1,scale=${W}:${scrimH}:flags=bilinear[scrim]`,
    `[${last}][scrim]overlay=x=0:y=${scrimTop}:format=auto:eof_action=repeat[base]`,
  )
  last = 'base'
  if (spec.logo) {
    graph.push(
      `[${n}:v]scale=w=300:h=110:force_original_aspect_ratio=decrease,format=rgba,` +
        `pad=iw+44:ih+32:22:16:color=white@0.94[logo]`,
      `[${last}][logo]overlay=x=${REEL.side}:y=${REEL.safeTop}:format=auto[withlogo]`,
    )
    last = 'withlogo'
  }
  const draw = spec.fonts ? items.map((t) => drawtext(t, spec.fonts as ReelFonts)) : []
  const end = Math.max(spec.seconds - 0.6, 0)
  graph.push(
    `[${last}]${[...draw, `fade=t=in:st=0:d=0.4`, `fade=t=out:st=${end}:d=0.6`, 'format=yuv420p'].join(',')}[out]`,
  )

  const kbps = videoKbps(spec.seconds, spec.rateFactor ?? 1)
  return {
    args: [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      '-threads',
      String(spec.threads),
      ...inputs,
      '-filter_complex',
      graph.join(';'),
      '-map',
      '[out]',
      '-map',
      '[aud]',
      '-t',
      String(spec.seconds),
      '-r',
      String(REEL.fps),
      '-c:v',
      'libx264',
      '-preset',
      spec.preset,
      '-crf',
      String(spec.crf),
      '-maxrate',
      `${kbps}k`,
      '-bufsize',
      `${kbps * 2}k`,
      '-profile:v',
      'high',
      '-level:v',
      '4.0',
      '-pix_fmt',
      'yuv420p',
      '-color_range',
      'tv',
      '-c:a',
      'aac',
      '-b:a',
      '32k',
      '-shortest',
      '-map_metadata',
      '-1',
      '-movflags',
      '+faststart',
      'out.mp4',
    ],
    textFiles: spec.fonts ? items.map((t) => ({ name: t.name, content: t.content })) : [],
  }
}
