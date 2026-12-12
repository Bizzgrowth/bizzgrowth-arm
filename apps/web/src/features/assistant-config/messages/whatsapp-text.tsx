import { Fragment, type ReactNode } from 'react'

/*
 * Formato simple de WhatsApp para las vistas previas: *negrita*, _cursiva_ y ~tachado~ (sin
 * anidar, como lo pinta la app). Respeta los saltos de línea.
 */

const TOKEN = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g

function inline(line: string): ReactNode[] {
  return line.split(TOKEN).map((part, i) => {
    const inner = part.slice(1, -1)
    const key = `${i}-${part}`
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*'))
      return <strong key={key}>{inner}</strong>
    if (part.length > 2 && part.startsWith('_') && part.endsWith('_'))
      return <em key={key}>{inner}</em>
    if (part.length > 2 && part.startsWith('~') && part.endsWith('~'))
      return <s key={key}>{inner}</s>
    return <Fragment key={key}>{part}</Fragment>
  })
}

export function WhatsappText({ text, className }: { text: string; className?: string }) {
  const lines = text.split('\n')
  return (
    <p className={className}>
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: líneas de un texto fijo, en orden
        <Fragment key={i}>
          {i > 0 && <br />}
          {inline(line)}
        </Fragment>
      ))}
    </p>
  )
}
