import type { ActionCtx } from './actions/types'
import { directChatKey } from './gate'
import { replyInChat } from './store'

/*
 * Auditoría 2 (H-1581): datos personales de propietarios (correo, celular completo) NUNCA en un
 * grupo. En el grupo va una respuesta mínima enmascarada y el detalle completo se manda por CHAT
 * DIRECTO a quien lo pidió (si tiene el nivel «Consultar y hacer cambios»; lo verifica quien llama).
 */

/** Manda un texto al chat directo de la persona (su celular o su LID). true = salió. */
export async function sendDirect(ctx: ActionCtx, text: string, log?: string): Promise<boolean> {
  const to = ctx.member.phone ?? (ctx.member.lid ? `${ctx.member.lid}@lid` : null)
  if (!to) return false
  const id = await replyInChat(ctx.deps, ctx.channel, {
    tenantId: ctx.scope.auth.tenant.id,
    chat: { chat: directChatKey(ctx.member.id), group: false },
    to,
    text,
    member: ctx.member,
    log,
  })
  return id !== null
}

export const SENT_DIRECT =
  'Te mandé el detalle por chat directo (datos personales: no van en el grupo).'
export const NO_DIRECT =
  'Los datos personales no van en el grupo y no pude escribirte por chat directo: pídemelo por chat directo.'
