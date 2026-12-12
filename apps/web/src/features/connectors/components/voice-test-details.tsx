import type { VoiceCatalog } from '@inmobiliaria/contracts'
import { formatDate } from '@/components/shared/formatters'
import { PreviewButton } from '@/features/assistant-config/components/voice-picker'

const GENDER = { female: 'Femenina', male: 'Masculina', unknown: 'Sin dato' } as const

/** Tras «Probar» ElevenLabs: plan, créditos y las voces de la cuenta (con vista previa). */
export function VoiceTestDetails({ catalog }: { catalog: VoiceCatalog }) {
  const { plan, voices } = catalog
  const pct = plan.creditsLimit > 0 ? Math.round((plan.creditsUsed / plan.creditsLimit) * 100) : 0
  return (
    <div className="grid gap-3 rounded-xl border bg-muted/30 p-3 text-xs" data-testid="voice-test">
      <div className="grid gap-1.5">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-medium text-sm">Plan {plan.tier}</span>
          <span className="text-muted-foreground">
            {plan.creditsLeft.toLocaleString('es-CO')} de{' '}
            {plan.creditsLimit.toLocaleString('es-CO')} créditos disponibles
          </span>
        </p>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Créditos usados"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.min(100, pct)}%` }}
          />
        </div>
        {plan.resetsAt && (
          <p className="text-muted-foreground">Se renuevan el {formatDate(plan.resetsAt)}.</p>
        )}
      </div>
      <div className="grid gap-1.5">
        <p className="font-medium">{voices.length} voces en tu cuenta</p>
        <ul className="grid max-h-56 gap-1 overflow-y-auto pr-1">
          {voices.map((v) => (
            <li key={v.voice_id} className="flex items-center gap-2 rounded-lg bg-card px-2 py-1.5">
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-medium">{v.name}</span>
                <span className="truncate text-muted-foreground">
                  {GENDER[v.gender]}
                  {v.accent ? ` · ${v.accent}` : ''}
                </span>
              </span>
              <PreviewButton voice={v} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
