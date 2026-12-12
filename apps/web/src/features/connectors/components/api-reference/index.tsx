import {
  PUBLIC_API_OPERATIONS,
  PUBLIC_API_RATE_LIMITS,
  PUBLIC_API_TAGS,
  type PublicApiOperation,
  publicApiCurl,
} from '@inmobiliaria/contracts'
import { Download, Search } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { CopyButton } from '@/components/shared/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { API_BASE } from '@/lib/env'
import { WebhookSignatureDocs } from '../../tabs/api-webhooks-docs'
import { apiBaseUrl } from './base-url'
import { OperationItem } from './operation-item'

export { apiBaseUrl } from './base-url'

/*
 * Referencia de la API pública generada desde el MISMO registro que usa la API para autorizar
 * y para `GET /v1/openapi.json` (`PUBLIC_API_OPERATIONS` de contracts): lo que se ve aquí es
 * exactamente lo que una API key puede invocar, con los esquemas estrictos y los mismos
 * ejemplos curl/JavaScript del documento OpenAPI.
 */

const L = PUBLIC_API_RATE_LIMITS
const whoami = PUBLIC_API_OPERATIONS.find((o) => o.id === 'whoami') as PublicApiOperation

function Rule({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)] content-start gap-0.5 rounded-lg border bg-muted/30 px-3 py-2">
      <strong className="font-medium text-foreground text-xs">{title}</strong>
      <span className="text-muted-foreground text-xs leading-relaxed">{children}</span>
    </li>
  )
}

/** Referencia navegable de la API pública (se abre desde la pestaña API keys). */
export function ApiReference() {
  const [search, setSearch] = useState('')
  const base = apiBaseUrl()
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    return PUBLIC_API_TAGS.map((tag) => ({
      tag,
      ops: PUBLIC_API_OPERATIONS.filter(
        (op) =>
          op.tag === tag &&
          (!q || `${op.method} ${op.path} ${op.summary}`.toLowerCase().includes(q)),
      ),
    })).filter((g) => g.ops.length > 0)
  }, [search])
  const test = publicApiCurl(whoami, base)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-5">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-3 text-sm" aria-label="Cómo empezar">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
            URL base
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-sm">{base}</code>
            <CopyButton value={base} label="Copiar URL base" size="icon-sm" />
          </div>
          <p className="text-muted-foreground text-xs">
            Todas las rutas empiezan por <code className="font-mono">/v1</code>. Envía tu API key en
            la cabecera <code className="font-mono">Authorization: Bearer imb_…</code>.
          </p>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
              Prueba tu clave
            </p>
            <CopyButton value={test} label="Copiar ejemplo de prueba" size="icon-sm" />
          </div>
          <pre className="overflow-x-auto rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed">
            {test}
          </pre>
        </div>
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
          <Rule title="Permisos">
            Lectura: solo consultas. Lectura y escritura: además crea y actualiza. Ninguna clave
            administra usuarios, facturación ni configuración (esas rutas responden 404).
          </Rule>
          <Rule title="Solo los campos documentados">
            Un campo que no existe responde 400 «Campo no reconocido». En los PATCH solo cambia lo
            que envíes.
          </Rule>
          <Rule title="Límites por minuto">
            Los de tu clave ({L.keyDefault} por defecto, hasta {L.keyMax}), {L.ipPerMinute} por IP y{' '}
            {L.tenantPerMinute} por inmobiliaria. Al superarlos: 429 con{' '}
            <code className="font-mono">Retry-After</code>.
          </Rule>
          <Rule title="Respuestas">
            Éxito <code className="font-mono">{'{ success: true, data }'}</code>; error{' '}
            <code className="font-mono">{'{ success: false, error: { code, message } }'}</code> en
            español. Listas con <code className="font-mono">page</code> y{' '}
            <code className="font-mono">pageSize</code>.
          </Rule>
        </ul>
        <Button asChild variant="outline" size="sm" className="justify-self-start">
          <a href={`${API_BASE}/v1/openapi.json`} target="_blank" rel="noreferrer" download>
            <Download />
            Descargar OpenAPI (JSON)
          </a>
        </Button>
      </section>
      <div className="relative">
        <Search
          aria-hidden="true"
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
        />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar endpoint"
          aria-label="Buscar endpoint"
          className="pl-9"
        />
      </div>
      {groups.length === 0 && (
        <p className="text-center text-muted-foreground text-sm">Ningún endpoint coincide.</p>
      )}
      {groups.map((g) => (
        <section key={g.tag} className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={g.tag}>
          <h3 className="font-semibold text-sm">{g.tag}</h3>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {g.ops.map((op) => (
              <OperationItem key={op.id} op={op} base={base} />
            ))}
          </ul>
        </section>
      ))}
      <div className="border-t pt-5">
        <WebhookSignatureDocs />
      </div>
    </div>
  )
}
