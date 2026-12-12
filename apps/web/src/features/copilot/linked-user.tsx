import type { CopilotConfig, CopilotMember } from '@inmobiliaria/contracts'
import { CircleCheck, Link2, Link2Off } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useUpdateMember } from './api'

export type TeamUser = CopilotConfig['team'][number]

/*
 * Usuario del equipo vinculado a una persona autorizada. Tomar/soltar chats y las
 * escalaciones lo exigen (se hacen como ese usuario, con su rol); sin vínculo el copiloto le dice a
 * la persona que un administrador la vincule aquí. Rotulado «Usuario del equipo: …» para no
 * confundirlo con «WhatsApp: Conectar WhatsApp».
 */
export function LinkedUser({
  member: x,
  team,
  linking,
  onLink,
  onDone,
}: {
  member: CopilotMember
  team: TeamUser[]
  linking: boolean
  onLink: () => void
  onDone: () => void
}) {
  const update = useUpdateMember()
  const user = team.find((u) => u.userId === x.userId)
  const save = (userId: string | null) => update.mutate({ id: x.id, userId }, { onSuccess: onDone })
  const label = <span className="text-muted-foreground">Usuario del equipo:</span>

  if (linking) {
    return (
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        {label}
        <Select onValueChange={(v) => save(v)} disabled={update.isPending}>
          <SelectTrigger
            size="sm"
            className="h-7 w-full text-xs sm:w-52"
            aria-label={`Usuario del equipo de ${x.name}`}
          >
            <SelectValue placeholder="Elige su usuario" />
          </SelectTrigger>
          <SelectContent>
            {team.map((u) => (
              <SelectItem key={u.userId} value={u.userId}>
                {u.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={onDone}>
          Cancelar
        </Button>
      </div>
    )
  }
  if (user) {
    return (
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        {label}
        <span className="inline-flex items-center gap-1 font-medium text-success">
          <CircleCheck className="size-3.5" aria-hidden="true" />
          {user.name}
        </span>
        <Button
          type="button"
          size="sm"
          variant="link"
          className="h-auto p-0 text-muted-foreground text-xs"
          onClick={() => save(null)}
          disabled={update.isPending}
          aria-label={`Desvincular el usuario de ${x.name}`}
        >
          <Link2Off aria-hidden="true" />
          Desvincular
        </Button>
      </div>
    )
  }
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
      {label}
      <span
        className="text-muted-foreground"
        title="Sin usuario no puede tomar chats ni gestionar escalaciones"
      >
        sin vincular
      </span>
      <Button
        type="button"
        size="sm"
        variant="link"
        className="h-auto p-0 text-xs"
        onClick={onLink}
        disabled={!team.length}
      >
        <Link2 aria-hidden="true" />
        Vincular usuario
      </Button>
    </div>
  )
}
