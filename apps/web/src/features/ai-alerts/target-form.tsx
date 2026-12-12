import {
  AI_ALERT_PLATFORM_TOPICS,
  AI_ALERT_TARGET_KIND_LABELS,
  AI_ALERT_TENANT_DEFAULT_TOPICS,
  type AiAlertTargetKind,
  type AiAlertTopic,
  normalizeAlertTarget,
} from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { type AlertScope, groupsQuery, useCreateTarget } from './api'
import { offeredTopics, TopicPicker } from './topic-picker'

// Textos según dónde se usa: la consola de plataforma no es una inmobiliaria.
const PLACEHOLDER: Record<AlertScope, Record<AiAlertTargetKind, string>> = {
  tenant: {
    email: 'equipo@tuinmobiliaria.com',
    whatsapp: '+57 300 123 4567',
    group: '120363…@g.us',
  },
  platform: { email: 'soporte@tuempresa.com', whatsapp: '+57 300 123 4567', group: '120363…@g.us' },
}
const NAME_PLACEHOLDER: Record<AlertScope, string> = {
  tenant: 'Gerencia, asesores…',
  platform: 'Soporte, desarrollo…',
}
const INVALID: Record<AiAlertTargetKind, string> = {
  email: 'Escribe un correo válido',
  whatsapp: 'Escribe un celular válido, por ejemplo +57 300 123 4567',
  group: 'El id del grupo termina en @g.us',
}

/** Agregar un destino: correo, celular de WhatsApp o grupo (de la lista del número o pegado) y qué avisos recibe. */
export function TargetForm({
  scope,
  full,
  emailConfigured,
}: {
  scope: AlertScope
  full: boolean
  emailConfigured: boolean
}) {
  // Abierto solo al pedirlo (como el resto del panel); arranca en un canal que sí funciona.
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<AiAlertTargetKind>(emailConfigured ? 'email' : 'whatsapp')
  const [value, setValue] = useState('')
  const [label, setLabel] = useState('')
  const offered = offeredTopics(scope, kind)
  // El copiloto nunca se marca por defecto (es para quien lo pida a propósito).
  const defaults = scope === 'platform' ? AI_ALERT_PLATFORM_TOPICS : AI_ALERT_TENANT_DEFAULT_TOPICS
  const [topics, setTopics] = useState<AiAlertTopic[]>([...defaults])
  const [error, setError] = useState<string | null>(null)
  const create = useCreateTarget(scope)
  const groups = useQuery(groupsQuery(scope === 'tenant' && kind === 'group'))
  const pickGroup = scope === 'tenant' && kind === 'group' && groups.data?.available === true

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!normalizeAlertTarget(kind, value)) {
      setError(INVALID[kind])
      return
    }
    setError(null)
    create.mutate(
      // La API recorta a lo que admite cada dueño (la plataforma: fallas de la IA y servidor).
      { kind, value, label: label.trim() || null, topics },
      {
        onSuccess: () => {
          setValue('')
          setLabel('')
          setTopics([...defaults])
          setOpen(false)
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  if (!open)
    return (
      <div>
        <Button variant="outline" onClick={() => setOpen(true)} disabled={full}>
          <Plus aria-hidden="true" />
          Agregar destino
        </Button>
      </div>
    )
  return (
    <form onSubmit={submit} noValidate className="grid gap-3 rounded-xl border p-3">
      <div className="grid gap-3 md:grid-cols-[11rem_minmax(0,1fr)_minmax(0,0.8fr)] md:items-start">
        <FormField label="Tipo">
          <Select
            value={kind}
            onValueChange={(v) => {
              const next = v as AiAlertTargetKind
              setKind(next)
              setValue('')
              setError(null)
              // Fuera de un grupo se quita el copiloto (solo se marca en grupos).
              const allowed = offeredTopics(scope, next)
              const kept = topics.filter((t) => allowed.includes(t))
              setTopics(kept.length ? kept : [...defaults])
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(AI_ALERT_TARGET_KIND_LABELS).map(([k, l]) => (
                <SelectItem key={k} value={k} disabled={k === 'email' && !emailConfigured}>
                  {k === 'email' && !emailConfigured ? `${l} (no configurado)` : l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField
          label={kind === 'email' ? 'Correo' : kind === 'whatsapp' ? 'Celular' : 'Grupo'}
          error={error ?? undefined}
          description={
            kind === 'group' && !pickGroup
              ? 'Pega el id del grupo donde está el número conectado.'
              : undefined
          }
        >
          {pickGroup ? (
            <Select value={value || undefined} onValueChange={setValue}>
              <SelectTrigger>
                <SelectValue placeholder="Elige el grupo" />
              </SelectTrigger>
              <SelectContent>
                {(groups.data?.groups ?? []).map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={PLACEHOLDER[scope][kind]}
              inputMode={kind === 'whatsapp' ? 'tel' : kind === 'email' ? 'email' : 'text'}
              autoComplete="off"
            />
          )}
        </FormField>
        <FormField label="Nombre (opcional)">
          <Input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={NAME_PLACEHOLDER[scope]}
            maxLength={80}
          />
        </FormField>
      </div>
      <TopicPicker value={topics} onChange={setTopics} topics={offered} />
      <div className="flex gap-2">
        <Button type="submit" loading={create.isPending} disabled={full || !value.trim()}>
          <Plus aria-hidden="true" />
          Agregar
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}
