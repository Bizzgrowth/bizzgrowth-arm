import {
  type CopilotMember,
  type CopilotPairingCode,
  isCopilotMemberRecognized,
  maskPhone,
} from '@inmobiliaria/contracts'
import { Pencil, Trash2, Unplug } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { formatPhone, PhoneInput } from '@/components/shared/phone-input'
import { RowActionsMenu } from '@/components/shared/row-actions-menu'
import { ActionContextMenu, tidyEntries } from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useDeleteMember, useUpdateMember } from './api'
import { ImagePermissions } from './image-permissions'
import { useSetMemberPermission } from './images-api'
import { LevelSelect, type MemberLevel } from './level-select'
import { LinkedUser, type TeamUser } from './linked-user'
import { PairingPanel, WhatsappStatus } from './pairing'
import { useDisconnectMember, useSetMemberOn } from './switch-api'

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')

/** Celular enmascarado y legible: «+57 300 ••• 0001». */
export function maskedPhone(phone: string | null): string {
  if (!phone) return 'Número oculto de WhatsApp'
  const parts = formatPhone(phone).split(' ')
  if (parts.length >= 4) return [...parts.slice(0, 2), '•••', ...parts.slice(3)].join(' ')
  return maskPhone(phone)
}

const since = (iso: string | null) =>
  iso
    ? `usó el copiloto el ${new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}`
    : 'aún no lo ha usado'

/**
 * Una persona del copiloto, clara de un vistazo: nombre y celular enmascarado; «WhatsApp:
 * Conectado ✓ / Falta conectar» con «Conectar WhatsApp»; nivel; «Usuario del equipo: …»; y el
 * interruptor Encendido/Apagado (efecto inmediato). En «⋯»: editar, desconectar WhatsApp y quitar.
 * Debajo, sus permisos de imágenes con IA (crear y editar / analizar), también inmediatos.
 */
export function MemberRow({ member: x, team }: { member: CopilotMember; team: TeamUser[] }) {
  const switchId = useId()
  const [editing, setEditing] = useState(false)
  const [linking, setLinking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [unplugging, setUnplugging] = useState(false)
  const [code, setCode] = useState<CopilotPairingCode | null>(null)
  const [name, setName] = useState(x.name)
  const [phone, setPhone] = useState(x.phone ?? '')
  const [error, setError] = useState<string | null>(null)
  const update = useUpdateMember()
  const remove = useDeleteMember()
  const power = useSetMemberOn()
  const disconnect = useDisconnectMember()
  const permission = useSetMemberPermission()
  const on = x.status === 'authorized'
  const connected = isCopilotMemberRecognized(x)

  const save = (e: FormEvent) => {
    e.preventDefault()
    update.mutate(
      { id: x.id, name: name.trim(), phone: phone || null },
      { onSuccess: () => setEditing(false), onError: (err) => setError(err.message) },
    )
  }

  const entries = tidyEntries([
    {
      type: 'item',
      id: 'edit',
      icon: <Pencil />,
      label: 'Editar',
      onSelect: () => {
        setName(x.name)
        setPhone(x.phone ?? '')
        setError(null)
        setEditing(true)
      },
    },
    connected
      ? {
          type: 'item',
          id: 'disconnect',
          icon: <Unplug />,
          label: 'Desconectar WhatsApp',
          onSelect: () => setUnplugging(true),
        }
      : null,
    { type: 'separator', id: 'sep-delete' },
    {
      type: 'item',
      id: 'delete',
      icon: <Trash2 />,
      label: 'Quitar de la lista',
      destructive: true,
      onSelect: () => setDeleting(true),
    },
  ])

  return (
    <ActionContextMenu entries={entries}>
      <li
        className={cn(
          'grid gap-1.5 px-4 py-2.5 transition-colors sm:gap-2 sm:py-3',
          !on && 'bg-muted/40',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
          <span
            aria-hidden="true"
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-full font-semibold text-xs transition-colors',
              on ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
            )}
          >
            {initials(x.name)}
          </span>
          <div className="grid min-w-0 flex-1">
            <span className={cn('truncate font-medium text-sm', !on && 'text-muted-foreground')}>
              {x.name}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {maskedPhone(x.phone)} · {since(x.lastSeenAt)}
            </span>
          </div>
          {/* En el celular el nivel baja a su propia línea, alineado con el nombre. */}
          <div className="order-last w-full pl-12 sm:order-none sm:w-60 sm:pl-0">
            <LevelSelect
              value={(x.canEdit ? 'edit' : 'query') as MemberLevel}
              onChange={(v) => update.mutate({ id: x.id, canEdit: v === 'edit' })}
              disabled={update.isPending || !on}
              label={`Qué puede hacer ${x.name}`}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* El texto «Encendido/Apagado» se ve desde sm; en el celular lo dice el interruptor. */}
            <Label htmlFor={switchId} className="justify-end text-muted-foreground text-xs sm:w-18">
              <span className="sr-only">{`Copiloto para ${x.name}: `}</span>
              <span className="sr-only sm:not-sr-only">{on ? 'Encendido' : 'Apagado'}</span>
            </Label>
            <Switch
              id={switchId}
              checked={on}
              onCheckedChange={(next) => power.mutate({ id: x.id, on: next, name: x.name })}
            />
          </div>
          <RowActionsMenu entries={entries} label={`Acciones de ${x.name}`} />
        </div>
        {/* Celular: «WhatsApp» y «Usuario del equipo» en la misma línea si caben; desde sm, 2 columnas. */}
        <div className="flex flex-wrap gap-x-5 gap-y-0 pl-12 text-xs sm:grid sm:grid-cols-2 sm:gap-x-6 sm:gap-y-0.5">
          <WhatsappStatus member={x} onCode={setCode} />
          <LinkedUser
            member={x}
            team={team}
            linking={linking}
            onLink={() => setLinking(true)}
            onDone={() => setLinking(false)}
          />
        </div>
        <ImagePermissions
          className="pl-12"
          collapsible
          value={{ canImages: x.canImages, canAnalyze: x.canAnalyze }}
          canEdit={x.canEdit}
          disabled={!on}
          name={x.name}
          onChange={(key, value) => permission.mutate({ id: x.id, key, value })}
        />
        {code && <PairingPanel code={code} onClose={() => setCode(null)} />}
        {editing ? (
          <form onSubmit={save} noValidate className="grid gap-3 sm:grid-cols-2">
            <Input
              aria-label="Nombre"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
            <PhoneInput value={phone} onChange={setPhone} aria-label="Celular de WhatsApp" />
            {error && <p className="text-destructive text-xs sm:col-span-2">{error}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" size="sm" loading={update.isPending}>
                Guardar
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        ) : null}
        <ConfirmDialog
          open={unplugging}
          onOpenChange={setUnplugging}
          title="¿Desconectar su WhatsApp?"
          description={`El copiloto deja de reconocer el WhatsApp de ${x.name} hasta que lo conectes con un código nuevo. Úsalo también si cambió de celular.`}
          confirmLabel="Desconectar"
          loading={disconnect.isPending}
          onConfirm={() => disconnect.mutate(x.id, { onSettled: () => setUnplugging(false) })}
        />
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          destructive
          title="¿Quitar a esta persona?"
          description={`${x.name} deja de poder usar el copiloto (sus mensajes se ignoran).`}
          confirmLabel="Quitar"
          loading={remove.isPending}
          onConfirm={() => remove.mutate(x.id, { onSettled: () => setDeleting(false) })}
        />
      </li>
    </ActionContextMenu>
  )
}
