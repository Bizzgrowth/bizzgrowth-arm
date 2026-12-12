import {
  type AssistantMenusConfig,
  MENU_CASE_META,
  MENU_CASES,
  type MenuCase,
  type MetaInteractive,
  metaInteractive,
  numberedMenuText,
  withOfficialFormat,
} from '@inmobiliaria/contracts'
import { CheckCheck, List, Reply } from 'lucide-react'
import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { sampleMessage, sampleReply } from './preview-samples'
import { WhatsappText } from './whatsapp-text'

/*
 * Vista previa EN VIVO de un menú: lo que verá el cliente por QR (texto numerado exacto
 * de `numberedMenuText`) y por la API oficial (botones o lista de `metaInteractive`, con los
 * recortes reales de Meta). Es la misma función que usa la API al enviar.
 */

const CASE_SHORT: Record<MenuCase, string> = {
  after_property: 'Inmueble',
  after_listing: 'Listado',
  offer_slots: 'Horarios',
  closing: 'Cierre',
}

export function MenuPreview({ config }: { config: AssistantMenusConfig }) {
  const [menuCase, setMenuCase] = useState<MenuCase>('after_property')
  const [via, setVia] = useState<'qr' | 'official'>('qr')
  const on = config.enabled && config.menus[menuCase].enabled
  const msg = sampleMessage(config, menuCase)
  return (
    <section
      aria-label="Vista previa"
      className="grid min-w-0 gap-3 rounded-2xl border bg-card p-3 shadow-xs sm:p-4"
    >
      <div className="grid gap-1">
        <h3 className="font-semibold text-sm">Vista previa</h3>
        <p className="text-muted-foreground text-xs">
          Así lo verá tu cliente. Cambia el formulario y se actualiza al instante.
        </p>
      </div>
      <fieldset className="grid gap-1.5">
        <legend className="sr-only">Caso a previsualizar</legend>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1">
          {MENU_CASES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={c === menuCase}
              title={MENU_CASE_META[c].title}
              onClick={() => setMenuCase(c)}
              className={cn(
                'h-8 truncate rounded-lg px-1.5 font-medium text-muted-foreground text-xs transition-colors hover:text-foreground',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                c === menuCase && 'bg-card text-foreground shadow-sm dark:bg-accent',
              )}
            >
              {CASE_SHORT[c]}
            </button>
          ))}
        </div>
      </fieldset>
      <Tabs value={via} onValueChange={(v) => setVia(v as 'qr' | 'official')} className="gap-3">
        <TabsList aria-label="Conexión" className="w-full">
          <TabsTrigger value="qr" className="flex-1">
            Por QR
          </TabsTrigger>
          <TabsTrigger value="official" className="flex-1">
            API oficial
          </TabsTrigger>
        </TabsList>
        <TabsContent value="qr">
          <ChatFrame>
            <Bubble text={on ? numberedMenuText(msg, config.qr) : sampleReply(menuCase)} />
          </ChatFrame>
        </TabsContent>
        <TabsContent value="official">
          <ChatFrame>
            {on ? (
              <OfficialMessage
                interactive={metaInteractive(withOfficialFormat(msg, config.official))}
              />
            ) : (
              <Bubble text={sampleReply(menuCase)} />
            )}
          </ChatFrame>
        </TabsContent>
      </Tabs>
      {!on && (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-muted-foreground text-xs">
          {config.enabled
            ? 'Este menú está apagado: el Empleado IA responde solo con texto.'
            : 'Los menús están apagados: el Empleado IA responde solo con texto.'}
        </p>
      )}
    </section>
  )
}

/** Fondo de chat (claro/oscuro con los tokens del tema). */
function ChatFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid="chat-frame"
      className="wa-preview grid min-h-64 content-start gap-1.5 rounded-xl border p-3"
    >
      <div className="mx-auto mb-1 w-fit rounded-md bg-card/90 px-2 py-0.5 text-[0.6875rem] text-muted-foreground shadow-xs">
        Hoy
      </div>
      {children}
    </div>
  )
}

function Meta() {
  return (
    <span className="float-right mt-1.5 ml-3 inline-flex translate-y-1 items-center gap-0.5 text-[0.6875rem] text-muted-foreground">
      10:24
      <CheckCheck className="size-3.5 text-info" aria-label="Leído" />
    </span>
  )
}

function Bubble({
  text,
  header,
  footer,
  className,
}: {
  text: string
  header?: string
  footer?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'wa-bubble w-fit min-w-0 max-w-[92%] rounded-xl rounded-tl-sm px-2.5 py-1.5 text-[0.8125rem] leading-snug shadow-xs',
        className,
      )}
    >
      {header && <p className="mb-1 break-words font-bold">{header}</p>}
      <WhatsappText text={text} className="whitespace-pre-wrap break-words" />
      {footer && <p className="mt-1 break-words text-muted-foreground text-xs">{footer}</p>}
      <Meta />
    </div>
  )
}

function OfficialMessage({ interactive }: { interactive: MetaInteractive }) {
  const [open, setOpen] = useState(false)
  const header = interactive.header?.text
  const footer = interactive.footer?.text
  if (interactive.type === 'button') {
    return (
      <div className="grid w-fit min-w-0 max-w-[92%] gap-0.5" data-testid="meta-buttons">
        <Bubble
          text={interactive.body.text}
          header={header}
          footer={footer}
          className="max-w-full"
        />
        {interactive.action.buttons.map((b) => (
          <div
            key={b.reply.id}
            className="wa-bubble flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-3 font-medium text-[0.8125rem] text-info shadow-xs"
          >
            <Reply className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{b.reply.title}</span>
          </div>
        ))}
      </div>
    )
  }
  const rows = interactive.action.sections.flatMap((s) => s.rows)
  return (
    <div className="grid w-fit min-w-0 max-w-[92%] gap-1" data-testid="meta-list">
      <div className="wa-bubble overflow-hidden rounded-xl rounded-tl-sm text-[0.8125rem] shadow-xs">
        <div className="px-2.5 py-1.5">
          {header && <p className="mb-1 break-words font-bold">{header}</p>}
          <WhatsappText text={interactive.body.text} className="whitespace-pre-wrap break-words" />
          {footer && <p className="mt-1 break-words text-muted-foreground text-xs">{footer}</p>}
          <Meta />
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex h-10 w-full items-center justify-center gap-1.5 border-t font-medium text-info transition-colors hover:bg-accent/40"
        >
          <List className="size-4" aria-hidden="true" />
          {interactive.action.button}
        </button>
      </div>
      {open && (
        <div className="wa-bubble grid overflow-hidden rounded-xl text-[0.8125rem] shadow-md">
          <p className="border-b px-3 py-2 text-center font-semibold">
            {interactive.action.sections[0]?.title}
          </p>
          <ul aria-label={`Opciones de «${interactive.action.button}»`}>
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 border-b px-3 py-2 last:border-b-0">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate">{r.title}</span>
                  {r.description && (
                    <span className="truncate text-muted-foreground text-xs">{r.description}</span>
                  )}
                </span>
                <span aria-hidden="true" className="wa-radio size-4 shrink-0 rounded-full" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
