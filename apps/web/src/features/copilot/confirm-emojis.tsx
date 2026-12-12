import {
  COPILOT_CONFIRM_SUGGESTED,
  type CopilotConfirmConfig,
  confirmEmojiHint,
  copilotConfirmConfigSchema,
  defaultCopilotConfirmConfig,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { CheckCheck, RotateCcw, ShieldCheck, SmilePlus } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { WhatsappText } from '@/features/assistant-config/messages/whatsapp-text'
import { copilotConfirmQuery, useSaveCopilotConfirm } from './confirm-api'
import { EmojiList } from './emoji-list'

/*
 * «Confirmar con emojis», dentro de Configuración › Notificaciones ›
 * Copiloto del equipo. Qué emojis valen como SÍ / NO sobre el resumen de un cambio y por qué vía
 * (reaccionar al resumen o responder solo con el emoji), con la vista previa de cómo lo explica el
 * resumen en un chat directo y en un grupo. Errores en vivo con el MISMO esquema que valida la API;
 * «Restaurar» vuelve a 👍 ✅ ✔️ 👌 / 👎 ❌ 🚫 (hay que guardar). Rige desde el siguiente mensaje.
 */

const same = (a: CopilotConfirmConfig, b: CopilotConfirmConfig) =>
  JSON.stringify(a) === JSON.stringify(b)

/** Igual que el texto del copiloto (`CONFIRM_HINT` de la API) con los emojis del borrador. */
const hintFor = (c: CopilotConfirmConfig, group: boolean) => {
  const emojis = confirmEmojiHint(c, group)
  return `Responde *SÍ*${group ? ' citando este mensaje' : ''} para hacerlo o *NO* para cancelar (vence en 10 min).${emojis ? ` ${emojis}` : ''} Si quieres cambiar algo, dímelo aquí mismo.`
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="grid gap-0.5">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        <p className="text-pretty text-muted-foreground text-xs">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

/** El resumen tal como lo verá la persona en WhatsApp. */
function Preview({ config }: { config: CopilotConfirmConfig }) {
  const [chat, setChat] = useState<'direct' | 'group'>('direct')
  const group = chat === 'group'
  const text = `✏️ *Apto 101*\n• Habitaciones: 2 → *3*\n\n${hintFor(config, group)}`
  return (
    <section aria-label="Vista previa del resumen" className="grid content-start gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="font-medium text-sm">Así lo explica el resumen</h5>
        <Tabs value={chat} onValueChange={(v) => setChat(v as 'direct' | 'group')}>
          <TabsList>
            <TabsTrigger value="direct">Chat directo</TabsTrigger>
            <TabsTrigger value="group">Grupo</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div
        className="grid content-start rounded-xl border p-3"
        style={{
          backgroundColor: 'color-mix(in oklab, var(--color-muted) 85%, var(--color-success) 8%)',
          backgroundImage:
            'radial-gradient(color-mix(in oklab, var(--color-foreground) 7%, transparent) 1px, transparent 1px)',
          backgroundSize: '14px 14px',
        }}
      >
        <div className="max-w-[min(26rem,100%)] rounded-xl rounded-tl-sm bg-card px-3 py-2 text-card-foreground text-sm shadow-xs">
          {group && <p className="mb-0.5 font-medium text-primary text-xs">Empleado IA</p>}
          <WhatsappText text={text} className="text-pretty break-words leading-relaxed" />
          <span className="mt-1 flex items-center justify-end gap-0.5 text-[0.6875rem] text-muted-foreground">
            10:24
            <CheckCheck className="size-3.5 text-info" aria-label="Leído" />
          </span>
        </div>
        {config.asReaction && config.yes[0] && (
          <span className="-mt-2 ml-3 w-fit rounded-full border bg-card px-1.5 py-0.5 text-sm shadow-xs">
            {config.yes[0]}
          </span>
        )}
      </div>
    </section>
  )
}

function Editor({ saved }: { saved: CopilotConfirmConfig }) {
  const [draft, setDraft] = useState(saved)
  const save = useSaveCopilotConfirm()
  const parsed = copilotConfirmConfigSchema.safeParse(draft)
  const error = parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Revisa los emojis')
  const dirty = !same(draft, saved)
  const defaults = defaultCopilotConfirmConfig()
  const set = (patch: Partial<CopilotConfirmConfig>) => setDraft((d) => ({ ...d, ...patch }))
  const off = !draft.asReaction && !draft.asMessage
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <EmojiList
          label="Emojis que confirman"
          hint="Valen como SÍ."
          tone="yes"
          value={draft.yes}
          other={draft.no}
          suggested={COPILOT_CONFIRM_SUGGESTED.yes}
          onChange={(yes) => set({ yes })}
        />
        <EmojiList
          label="Emojis que cancelan"
          hint="Valen como NO."
          tone="no"
          value={draft.no}
          other={draft.yes}
          suggested={COPILOT_CONFIRM_SUGGESTED.no}
          onChange={(no) => set({ no })}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="grid content-start gap-2">
          <Toggle
            label="Aceptar como reacción"
            hint="Reaccionar al resumen con el emoji (mantener presionado el mensaje)."
            checked={draft.asReaction}
            onChange={(asReaction) => set({ asReaction })}
          />
          <Toggle
            label="Aceptar como mensaje de respuesta"
            hint="Responder solo con el emoji: en un grupo citando el resumen; en el chat directo basta enviarlo."
            checked={draft.asMessage}
            onChange={(asMessage) => set({ asMessage })}
          />
          <p className="flex items-start gap-2 rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-xs">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
            <span className="text-pretty">
              Solo cuenta el emoji de la persona que pidió el cambio, autorizada y encendida, en el
              mismo chat y antes de que venza. Se revisa antes de todo: un emoji nunca pasa por la
              IA ni la de nadie más confirma.
            </span>
          </p>
          {off && (
            <p role="status" className="rounded-xl bg-muted/60 px-3 py-2 text-xs">
              Con las dos vías apagadas solo se confirma escribiendo SÍ o NO.
            </p>
          )}
        </div>
        <Preview config={draft} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        {error && (
          <p role="alert" className="basis-full text-destructive text-sm">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          className="-ml-2 mr-auto"
          onClick={() => setDraft(defaults)}
          disabled={same(draft, defaults)}
        >
          <RotateCcw aria-hidden="true" />
          Restaurar
        </Button>
        {/* En el celular, Descartar y Guardar comparten una fila con el mismo ancho. */}
        <div className="flex w-full gap-2 sm:w-auto">
          {dirty && (
            <Button
              type="button"
              variant="outline"
              className="flex-1 sm:flex-none"
              onClick={() => setDraft(saved)}
            >
              Descartar
            </Button>
          )}
          <Button
            type="button"
            className="flex-1 sm:flex-none"
            onClick={() => parsed.success && save.mutate(parsed.data)}
            disabled={!dirty || !parsed.success}
            loading={save.isPending}
          >
            Guardar
          </Button>
        </div>
      </div>
    </div>
  )
}

export function CopilotConfirmEmojis() {
  const q = useQuery(copilotConfirmQuery())
  return (
    <section aria-labelledby="confirm-emojis-title" className="grid gap-3 border-t pt-5">
      <div className="grid gap-1">
        <h4 id="confirm-emojis-title" className="flex items-center gap-2 font-medium">
          <SmilePlus className="size-4 text-primary" aria-hidden="true" />
          Confirmar con emojis
        </h4>
        <p className="text-pretty text-muted-foreground text-sm">
          Además de escribir SÍ o NO, quien pidió un cambio puede confirmarlo o cancelarlo con un
          emoji: reaccionando al resumen o respondiéndolo solo con el emoji. Elige cuáles cuentan.
        </p>
      </div>
      {q.isPending ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : q.isError ? (
        <p className="text-destructive text-sm">{q.error.message}</p>
      ) : (
        <Editor key={q.data.updatedAt ?? 'por-defecto'} saved={q.data.config} />
      )}
    </section>
  )
}
