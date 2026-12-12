import type { CopilotConfig } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { AtSign, Info, Plus, ShieldAlert, UserPlus } from 'lucide-react'
import { useId, useState } from 'react'
import { formatPhone } from '@/components/shared/phone-input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { copilotQuery } from './api'
import { CopilotConfirmEmojis } from './confirm-emojis'
import { CopilotHowTo } from './how-to'
import { CopilotImagesConfigCard } from './images-config'
import { type MemberDraft, MemberForm } from './member-form'
import { MemberRow } from './member-row'
import { copilotSwitchQuery, useSetCopilotSwitch } from './switch-api'
import { CopilotVoiceCalls } from './voice-calls'
import { CopilotWebSearchCard } from './web-search-config'

/*
 * Configuración › Notificaciones › «Copiloto del equipo» = QUIÉN: las personas a las
 * que obedece el Empleado IA (DÓNDE lo dice «Avisos al equipo»: los grupos con el tema
 * «Copiloto del equipo»; por chat directo cada persona le escribe a la línea sin registrar nada
 * más). Interruptor general arriba (efecto inmediato), «Cómo se usa» en 3 pasos y cada persona con
 * su WhatsApp conectado o por conectar, nivel, usuario del equipo e interruptor propio.
 * Aviso si en un grupo no se pudo identificar la línea (sin eso la mención @ no la despierta).
 * Al final, «Confirmar con emojis» (qué emojis valen como SÍ / NO y por qué vía).
 * Y «Llamadas de voz» (llamar por WhatsApp al número del copiloto, con PIN).
 * Y «Imágenes con IA» (interruptor, topes, uso de hoy y aviso en la ficha pública).
 */

const when = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })

/** Quién escribió sin estar autorizado. El nombre lo puso esa persona en WhatsApp: no se cree. */
function UnknownSenders({
  list,
  onAuthorize,
}: {
  list: CopilotConfig['unknownSenders']
  onAuthorize: (d: MemberDraft) => void
}) {
  if (!list.length) return null
  return (
    <div className="grid gap-2 rounded-xl border border-warning/40 bg-warning/5 p-3">
      <p className="flex items-center gap-2 font-medium text-sm">
        <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
        Le escribieron personas que no están autorizadas (se ignoraron)
      </p>
      <ul className="grid gap-1.5">
        {list.map((u) => (
          <li
            key={`${u.phone}-${u.lid}`}
            className="flex flex-wrap items-center justify-between gap-2 text-sm sm:flex-nowrap"
          >
            <span className="min-w-0 flex-1">
              <span className="font-medium">
                {u.phone ? formatPhone(u.phone) : 'Número oculto de WhatsApp'}
              </span>
              <span className="text-muted-foreground">
                {u.name ? ` · nombre en WhatsApp «${u.name}» (no verificado)` : ''} · {u.attempts}{' '}
                {u.attempts === 1 ? 'vez' : 'veces'}, la última {when(u.lastAt)}
              </span>
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                onAuthorize({ phone: u.phone, lid: u.lid, unverifiedName: u.name ?? null })
              }
            >
              Autorizar
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Interruptor general de la inmobiliaria («Copiloto del equipo: Encendido / Apagado»). */
function GeneralSwitch() {
  const id = useId()
  const q = useQuery(copilotSwitchQuery())
  const set = useSetCopilotSwitch()
  const on = q.data?.enabled ?? false
  return (
    <div className="flex items-center gap-2 rounded-full border bg-muted/30 py-1 pr-1.5 pl-3">
      <Label htmlFor={id} className="text-sm">
        <span className="sr-only">Copiloto del equipo: </span>
        {q.isPending ? 'Cargando…' : on ? 'Encendido' : 'Apagado'}
      </Label>
      <Switch
        id={id}
        checked={on}
        disabled={q.isPending || q.isError}
        onCheckedChange={(next) => set.mutate(next)}
      />
    </div>
  )
}

export function CopilotSection() {
  const q = useQuery(copilotQuery())
  const power = useQuery(copilotSwitchQuery())
  const [draft, setDraft] = useState<MemberDraft | null>(null)
  const off = power.data?.enabled === false
  return (
    <SettingsSection
      title="Copiloto del equipo"
      description="Quién puede pedirle cosas al Empleado IA por WhatsApp: por chat directo a la línea o, en los grupos con «Copiloto del equipo» en Avisos, mencionándolo con @ o respondiéndole. Cualquier otra persona se ignora. Todo cambio se muestra antes y se guarda solo con el SÍ de quien lo pidió."
      actions={<GeneralSwitch />}
    >
      {q.isPending ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <div className="grid gap-4">
          {off && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-sm"
            >
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              El copiloto está apagado: no le responde a nadie (ni en grupos ni por chat directo).
            </p>
          )}
          {q.data.lineIssues.map((i) => (
            <p
              key={i.group}
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm"
            >
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              {i.message}
            </p>
          ))}
          <CopilotHowTo />
          <UnknownSenders list={q.data.unknownSenders} onAuthorize={setDraft} />
          {q.data.members.length === 0 ? (
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <AtSign className="size-4 shrink-0" aria-hidden="true" />
              Aún no hay personas: mientras tanto el copiloto no le responde a nadie.
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {q.data.members.map((m) => (
                <MemberRow key={m.id} member={m} team={q.data.team} />
              ))}
            </ul>
          )}
          {draft ? (
            <MemberForm key={JSON.stringify(draft)} initial={draft} onDone={() => setDraft(null)} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={() => setDraft({})}>
                <Plus aria-hidden="true" />
                Agregar persona
              </Button>
              {q.data.teamCandidates.length > 0 && (
                <span className="text-muted-foreground text-sm">
                  o agrega a alguien del equipo:
                </span>
              )}
              {q.data.teamCandidates.slice(0, 6).map((c) => (
                <Button
                  key={c.userId}
                  variant="ghost"
                  onClick={() => setDraft({ name: c.name, phone: c.phone, userId: c.userId })}
                  title={`Agregar a ${c.name} (${formatPhone(c.phone)}), del equipo`}
                >
                  <UserPlus aria-hidden="true" />
                  {c.name}
                </Button>
              ))}
            </div>
          )}
          <CopilotConfirmEmojis />
          <CopilotVoiceCalls />
          <CopilotImagesConfigCard />
          <CopilotWebSearchCard />
        </div>
      )}
    </SettingsSection>
  )
}
