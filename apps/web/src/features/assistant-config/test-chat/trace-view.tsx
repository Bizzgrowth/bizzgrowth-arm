import type { AssistantTestTrace } from '@inmobiliaria/contracts'
import {
  BookOpen,
  CheckCircle2,
  Gauge,
  type LucideIcon,
  ShieldCheck,
  TriangleAlert,
  UserRoundCheck,
  Wrench,
  XCircle,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/*
 * «Qué pasó en esta respuesta», en lenguaje simple: qué hizo el asistente (simulado: nada quedó
 * guardado ni se envió), qué leyó de tus documentos, qué ocultó el filtro, cuánto consumió y si
 * en producción pasaría la conversación a un asesor.
 */

const TOOL_NAMES: Record<string, string> = {
  buscar_propiedades: 'Buscó propiedades',
  enviar_media: 'Envió fotos o video',
  actualizar_lead: 'Anotó datos del cliente',
  consultar_historial: 'Revisó la conversación anterior',
  crear_escalacion: 'Pasaría la conversación a un asesor',
  consultar_disponibilidad: 'Consultó horarios libres',
  solicitar_cita: 'Agendaría la visita',
  reprogramar_cita: 'Cambiaría la hora de la visita',
  cancelar_cita: 'Cancelaría la visita',
  confirmar_asistencia: 'Registraría la confirmación',
}

/** Tipos de hallazgo del filtro de salida (`messaging/output-filter.ts`). */
const FILTER_KINDS: Record<string, string> = {
  phone: 'teléfonos',
  email: 'correos',
  coordinates: 'coordenadas',
  secret: 'datos internos',
  name: 'nombres de propietarios',
  address: 'direcciones exactas',
}

export const toolName = (name: string) => TOOL_NAMES[name] ?? name.replaceAll('_', ' ')

function Row({
  icon: Icon,
  title,
  children,
  tone = 'muted',
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
  tone?: 'muted' | 'warning' | 'success'
}) {
  return (
    <div className="flex gap-2.5">
      <span
        aria-hidden="true"
        className={cn(
          'mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg',
          tone === 'warning'
            ? 'bg-warning/15 text-warning-foreground dark:text-warning'
            : tone === 'success'
              ? 'bg-success/12 text-success'
              : 'bg-muted text-muted-foreground',
        )}
      >
        <Icon className="size-3.5" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="font-medium text-xs">{title}</span>
        <div className="text-muted-foreground text-xs leading-relaxed">{children}</div>
      </div>
    </div>
  )
}

const versionLabel = (v: AssistantTestTrace['version']) =>
  v.mode === 'draft'
    ? 'el borrador'
    : v.mode === 'default'
      ? 'los valores por defecto'
      : v.number
        ? `la versión ${v.number}`
        : 'la publicada'

export function TraceView({ trace, fallback }: { trace: AssistantTestTrace; fallback: boolean }) {
  const masked = trace.filter.masked
  const kinds = trace.filter.kinds.filter((k) => k !== 'never_say').map((k) => FILTER_KINDS[k] ?? k)
  return (
    <div className="grid gap-3.5" data-testid="test-trace">
      <p className="text-[0.7rem] text-muted-foreground">
        Con {versionLabel(trace.version)} ·{' '}
        {(trace.durationMs / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} s ·
        simulado: nada se guardó ni se envió.
      </p>
      <Row icon={Wrench} title={trace.tools.length ? 'Lo que hizo' : 'No usó herramientas'}>
        {trace.tools.length > 0 && (
          <ul className="grid gap-1">
            {trace.tools.map((t, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: una herramienta puede repetirse
              <li key={`${t.name}-${i}`} className="flex items-start gap-1.5">
                {t.success ? (
                  <CheckCircle2
                    className="mt-0.5 size-3.5 shrink-0 text-success"
                    aria-label="Bien"
                  />
                ) : (
                  <XCircle
                    className="mt-0.5 size-3.5 shrink-0 text-destructive"
                    aria-label="Falló"
                  />
                )}
                <span>
                  <span className="text-foreground">{toolName(t.name)}</span>
                  {t.summary ? ` — ${t.summary}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Row>
      <Row icon={BookOpen} title="Lo que leyó de tus documentos">
        {trace.rag.chunks === 0
          ? 'Nada: respondió sin tus documentos.'
          : `${trace.rag.chunks} ${trace.rag.chunks === 1 ? 'fragmento' : 'fragmentos'}${
              trace.rag.bestScore !== null
                ? ` (parecido máximo ${Math.round(trace.rag.bestScore * 100)} %)`
                : ''
            } de ${trace.rag.documents.join(', ') || 'tus documentos'}.`}
      </Row>
      <Row
        icon={ShieldCheck}
        title="Filtro de seguridad"
        tone={masked || trace.filter.blockedSentences ? 'success' : 'muted'}
      >
        {masked === 0 && trace.filter.blockedSentences === 0
          ? 'No tuvo que ocultar nada.'
          : [
              masked > 0 &&
                `Ocultó ${masked} ${masked === 1 ? 'dato privado' : 'datos privados'}${kinds.length ? ` (${kinds.join(', ')})` : ''}.`,
              trace.filter.blockedSentences > 0 &&
                `Quitó ${trace.filter.blockedSentences} ${trace.filter.blockedSentences === 1 ? 'oración' : 'oraciones'} por «Nunca decir».`,
            ]
              .filter(Boolean)
              .join(' ')}
      </Row>
      <Row
        icon={UserRoundCheck}
        title={trace.wouldEscalate || fallback ? 'Pasaría a un asesor' : 'No pasaría a un asesor'}
        tone={trace.wouldEscalate || fallback ? 'warning' : 'muted'}
      >
        {trace.wouldEscalate || fallback
          ? 'En una conversación real, una persona del equipo tomaría el caso.'
          : 'El Empleado IA sigue atendiendo.'}
      </Row>
      {trace.usage && (
        <Row icon={Gauge} title="Consumo">
          {trace.usage.tokensIn.toLocaleString('es-CO')} tokens leídos ·{' '}
          {trace.usage.tokensOut.toLocaleString('es-CO')} escritos · {trace.usage.rounds}{' '}
          {trace.usage.rounds === 1 ? 'vuelta' : 'vueltas'}
          {trace.usage.deadlineHit ? ' · se acabó el tiempo' : ''}
        </Row>
      )}
      {trace.warnings.length > 0 && (
        <Row icon={TriangleAlert} title="Avisos" tone="warning">
          <ul className="grid gap-0.5">
            {trace.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Row>
      )}
    </div>
  )
}
