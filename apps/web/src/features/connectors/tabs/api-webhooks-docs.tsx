import {
  WEBHOOK_EVENT_DATA_EXAMPLES,
  WEBHOOK_EVENT_GROUPS,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
} from '@inmobiliaria/contracts'
import { CopyButton } from '@/components/shared/copy-button'

/*
 * Cómo verificar la firma de los webhooks salientes. Se muestra en la sección Webhooks
 * (Configuración → API keys) y al final de la referencia de la API. Mismo algoritmo que firma
 * la API (`apps/api/src/modules/webhooks-out/signature.ts`).
 */

export const NODE_VERIFY_EXAMPLE = `import { createHmac, timingSafeEqual } from 'node:crypto'
import express from 'express'

const SECRET = process.env.INMO_WEBHOOK_SECRET // whsec_…
const TOLERANCIA_S = ${WEBHOOK_SIGNATURE_TOLERANCE_SECONDS}

function firmaValida(cabecera, cuerpo) {
  const partes = Object.groupBy(
    (cabecera ?? '').split(',').map((p) => p.trim().split('=')),
    ([k]) => k,
  )
  const t = Number(partes.t?.[0]?.[1])
  if (!t || Math.abs(Date.now() / 1000 - t) > TOLERANCIA_S) return false
  const esperada = createHmac('sha256', SECRET).update(\`\${t}.\${cuerpo}\`).digest()
  return (partes.v1 ?? []).some(([, hex]) => {
    const recibida = Buffer.from(hex, 'hex')
    return recibida.length === esperada.length && timingSafeEqual(recibida, esperada)
  })
}

const app = express()
// Usa el cuerpo CRUDO: re-serializar el JSON cambia los bytes y la firma no coincide.
app.post('/webhooks/inmo', express.raw({ type: 'application/json' }), (req, res) => {
  const cuerpo = req.body.toString('utf8')
  if (!firmaValida(req.get('${WEBHOOK_SIGNATURE_HEADER}'), cuerpo)) return res.sendStatus(400)
  const evento = JSON.parse(cuerpo)
  // Deduplica con evento.id (llega igual en los reintentos) y responde rápido (< 10 s).
  res.sendStatus(204)
})`

export const CURL_SIGN_EXAMPLE = `# Simula una entrega firmada contra tu servidor (bash + openssl)
SECRET='whsec_…'
BODY='{"id":"prueba-1","type":"webhook.test","createdAt":"2026-11-07T15:00:00.000Z","tenantId":"<uuid>","data":{}}'
T=$(date +%s)
FIRMA=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')
curl -X POST https://tu-servidor.com/webhooks/inmo \\
  -H "Content-Type: application/json" \\
  -H "${WEBHOOK_SIGNATURE_HEADER}: t=$T,v1=$FIRMA" \\
  -d "$BODY"`

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{title}</p>
        <CopyButton value={code} label={`Copiar ${title.toLowerCase()}`} size="icon-sm" />
      </div>
      <pre className="max-h-80 overflow-auto rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed">
        {code}
      </pre>
    </div>
  )
}

/** Guía de verificación de la firma + catálogo de eventos. */
export function WebhookSignatureDocs({ showEvents = true }: { showEvents?: boolean }) {
  return (
    <section
      className="grid grid-cols-[minmax(0,1fr)] gap-4 text-sm"
      aria-label="Webhooks: verificar la firma"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h3 className="font-semibold text-sm">Webhooks: cómo verificar la firma</h3>
        <p className="text-muted-foreground">
          Cada evento llega como <code className="font-mono">POST</code> JSON con la cabecera{' '}
          <code className="break-all font-mono">
            {WEBHOOK_SIGNATURE_HEADER}: t=&lt;unix&gt;,v1=&lt;hex&gt;
          </code>
          .
        </p>
        <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
          <li>
            Toma el cuerpo <strong className="text-foreground">crudo</strong> (sin volver a
            serializarlo) y el valor de <code className="font-mono">t</code>.
          </li>
          <li>
            Calcula <code className="font-mono">HMAC-SHA256(secreto, "t.cuerpo")</code> en
            hexadecimal con tu secreto <code className="font-mono">whsec_…</code>.
          </li>
          <li>
            Compáralo en tiempo constante con cada <code className="font-mono">v1</code> (tras rotar
            el secreto llegan dos durante 24 h).
          </li>
          <li>
            Rechaza la petición si <code className="font-mono">t</code> difiere más de{' '}
            {WEBHOOK_SIGNATURE_TOLERANCE_SECONDS / 60} minutos de tu reloj (evita repeticiones).
          </li>
          <li>
            Responde 2xx en menos de 10 s. Si no, reintentamos con espera creciente (1, 3, 9, 27
            min… hasta 12 h) y, tras varios fallos seguidos, desactivamos el webhook y te avisamos.
            Deduplica con el <code className="font-mono">id</code> del evento.
          </li>
        </ol>
      </div>
      <CodeBlock title="Ejemplo en Node.js" code={NODE_VERIFY_EXAMPLE} />
      <CodeBlock title="Prueba con curl" code={CURL_SIGN_EXAMPLE} />
      {showEvents && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h3 className="font-semibold text-sm">Eventos disponibles</h3>
          <p className="text-muted-foreground text-xs">
            <code className="font-mono">data</code> lleva solo identificadores: consulta el detalle
            con la API (por ejemplo <code className="font-mono">GET /v1/leads/&#123;id&#125;</code>
            ).
          </p>
          <ul className="grid grid-cols-[minmax(0,1fr)] divide-y rounded-lg border text-xs">
            {WEBHOOK_EVENT_GROUPS.flatMap((g) => g.events).map((e) => (
              <li
                key={e}
                className="grid grid-cols-[minmax(0,1fr)] gap-0.5 px-3 py-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]"
              >
                <span className="grid">
                  <code className="font-medium font-mono">{e}</code>
                  <span className="text-muted-foreground">{WEBHOOK_EVENT_LABELS[e]}</span>
                </span>
                <code className="min-w-0 break-all font-mono text-muted-foreground">
                  {JSON.stringify(WEBHOOK_EVENT_DATA_EXAMPLES[e])}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
