import {
  type AssistantMenusConfig,
  defaultAssistantMenusConfig,
  MENU_ACTION_META,
  MENU_ACTIONS,
  MENU_CASE_META,
  MENU_INTRO_MAX,
  MENU_MAX_OPTIONS,
  type MenuAction,
  type MenuCase,
  type MenuOptionConfig,
  menuKindFor,
  optionTitleMax,
  type StaticMenuCase,
} from '@inmobiliaria/contracts'
import { ArrowDown, ArrowUp, ChevronDown, Plus, X } from 'lucide-react'
import {
  ActionContextMenu,
  ActionDropdownMenu,
  type ActionMenuEntry,
  tidyEntries,
} from '@/components/ui/action-menu'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { CharCount, MessageBlock } from './message-block'
import type { MenusForm } from './use-menus-form'

/*
 * Un caso de menú del Empleado IA de clientes (después de un inmueble, de un listado, al
 * ofrecer horarios o al cerrar): encendido, introducción y, en los de opciones fijas, las opciones
 * (texto, orden, agregar y quitar) SOLO entre las acciones del catálogo (lo que el asistente de
 * verdad sabe hacer). Los dinámicos (inmuebles listados, cupos libres) solo fijan cuántos.
 */

const isStatic = (c: MenuCase): c is StaticMenuCase => c === 'after_property' || c === 'closing'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function MenuCaseBlock({
  menuCase,
  form,
  locked,
}: {
  menuCase: MenuCase
  form: MenusForm
  locked: boolean
}) {
  const meta = MENU_CASE_META[menuCase]
  const menu = form.draft.menus[menuCase]
  const base = `menus.${menuCase}`
  const setMenu = (patch: Partial<AssistantMenusConfig['menus'][MenuCase]>) =>
    form.setDraft((d) => ({
      ...d,
      menus: { ...d.menus, [menuCase]: { ...d.menus[menuCase], ...patch } },
    }))
  return (
    <MessageBlock
      title={meta.title}
      description={meta.description}
      enabled={menu.enabled}
      onEnabledChange={(enabled) => setMenu({ enabled })}
      onRestore={() => form.restore(menuCase)}
      isDefault={same(menu, defaultAssistantMenusConfig().menus[menuCase])}
      locked={locked}
      invalid={form.blockHasErrors(`${base}.`)}
    >
      <FormField
        label="Introducción"
        description="El texto que va antes de las opciones."
        error={form.errorAt(`${base}.intro`)}
        labelAside={<CharCount value={menu.intro} max={MENU_INTRO_MAX} />}
      >
        <Input
          value={menu.intro}
          disabled={locked}
          onChange={(e) => setMenu({ intro: e.target.value })}
        />
      </FormField>
      {isStatic(menuCase) && 'options' in menu ? (
        <OptionsEditor
          options={menu.options}
          onChange={(options) => setMenu({ options })}
          errorAt={(i, f) => form.errorAt(`${base}.options.${i}.${f}`)}
          listError={form.errorAt(`${base}.options`)}
          locked={locked}
        />
      ) : 'max_options' in menu ? (
        <FormField
          label="Opciones como máximo"
          description={
            menuCase === 'offer_slots'
              ? 'Cupos libres reales de la agenda. Hasta 3 salen como botones; de 4 a 10, como lista.'
              : 'Inmuebles del listado, uno por opción. Hasta 3 salen como botones; de 4 a 10, como lista.'
          }
          error={form.errorAt(`${base}.max_options`)}
          className="max-w-xs"
        >
          <Input
            type="number"
            inputMode="numeric"
            min={2}
            max={MENU_MAX_OPTIONS}
            value={menu.max_options}
            disabled={locked}
            onChange={(e) => setMenu({ max_options: Number(e.target.value) || 0 })}
          />
        </FormField>
      ) : null}
    </MessageBlock>
  )
}

function OptionsEditor({
  options,
  onChange,
  errorAt,
  listError,
  locked,
}: {
  options: MenuOptionConfig[]
  onChange: (o: MenuOptionConfig[]) => void
  errorAt: (index: number, field: 'title' | 'action') => string | undefined
  listError?: string
  locked: boolean
}) {
  const max = optionTitleMax(options.length)
  const kind = menuKindFor(options.length) === 'buttons' ? 'botones' : 'lista'
  const unused = MENU_ACTIONS.filter((a) => !options.some((o) => o.action === a))
  const move = (from: number, to: number) => {
    const next = [...options]
    const [item] = next.splice(from, 1)
    if (item) next.splice(to, 0, item)
    onChange(next)
  }
  const add = (action: MenuAction) =>
    onChange([...options, { action, title: MENU_ACTION_META[action].title }])
  const rowEntries = (i: number): ActionMenuEntry[] =>
    locked
      ? []
      : tidyEntries([
          {
            type: 'item',
            id: 'up',
            icon: <ArrowUp />,
            label: 'Subir',
            disabled: i === 0,
            onSelect: () => move(i, i - 1),
          },
          {
            type: 'item',
            id: 'down',
            icon: <ArrowDown />,
            label: 'Bajar',
            disabled: i === options.length - 1,
            onSelect: () => move(i, i + 1),
          },
          { type: 'separator', id: 'sep-remove' },
          {
            type: 'item',
            id: 'remove',
            icon: <X />,
            label: 'Quitar',
            destructive: true,
            disabled: options.length <= 1,
            onSelect: () => onChange(options.filter((_, j) => j !== i)),
          },
        ])
  // «Agregar opción»: solo acciones del catálogo que aún no están (menú común del panel).
  const addEntries: ActionMenuEntry[] = tidyEntries([
    { type: 'label', id: 'catalog', label: 'Lo que el Empleado IA sabe hacer' },
    { type: 'separator', id: 'sep-catalog' },
    ...unused.map(
      (a): ActionMenuEntry => ({
        type: 'item',
        id: a,
        label: (
          <span className="grid gap-0.5">
            <span className="font-medium">{MENU_ACTION_META[a].label}</span>
            <span className="text-muted-foreground text-xs">{MENU_ACTION_META[a].does}</span>
          </span>
        ),
        onSelect: () => add(a),
      }),
    ),
  ])
  return (
    <fieldset className="grid gap-3" disabled={locked}>
      <legend className="mb-1 flex flex-wrap items-baseline gap-x-2 font-medium text-sm">
        Opciones
        <span className="font-normal text-muted-foreground text-xs">
          {options.length} · por la API oficial salen como {kind} (máximo {max} caracteres cada una)
        </span>
      </legend>
      <ol className="grid gap-2">
        {options.map((o, i) => {
          const err = errorAt(i, 'title') ?? errorAt(i, 'action')
          return (
            <ActionContextMenu key={o.action} entries={rowEntries(i)}>
              <li className="ac-option-row grid items-start gap-2 rounded-xl border bg-card p-2.5 sm:gap-3">
                <span
                  aria-hidden="true"
                  className="mt-2 grid size-7 place-items-center rounded-full bg-primary/10 font-semibold text-primary text-xs"
                >
                  {i + 1}
                </span>
                <div className="grid min-w-0 gap-1">
                  <Input
                    aria-label={`Texto de la opción ${i + 1}`}
                    aria-invalid={err ? true : undefined}
                    value={o.title}
                    disabled={locked}
                    className="pr-16"
                    onChange={(e) =>
                      onChange(
                        options.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)),
                      )
                    }
                    trailing={
                      <span className="pr-2">
                        <CharCount value={o.title} max={max} />
                      </span>
                    }
                  />
                  <p
                    className="truncate text-muted-foreground text-xs"
                    title={MENU_ACTION_META[o.action].does}
                  >
                    {MENU_ACTION_META[o.action].label} · {MENU_ACTION_META[o.action].does}
                  </p>
                  {err && (
                    <p role="alert" className="font-medium text-destructive text-xs">
                      {err}
                    </p>
                  )}
                </div>
                {!locked && (
                  <div className="ac-option-actions -mt-1 flex items-center gap-0.5 sm:mt-0 sm:pt-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Subir la opción ${i + 1}`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Bajar la opción ${i + 1}`}
                      disabled={i === options.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Quitar la opción ${i + 1}`}
                      disabled={options.length <= 1}
                      onClick={() => onChange(options.filter((_, j) => j !== i))}
                    >
                      <X />
                    </Button>
                  </div>
                )}
              </li>
            </ActionContextMenu>
          )
        })}
      </ol>
      {listError && (
        <p role="alert" className="font-medium text-destructive text-xs">
          {listError}
        </p>
      )}
      {!locked && unused.length > 0 && options.length < MENU_MAX_OPTIONS && (
        <ActionDropdownMenu
          entries={addEntries}
          align="start"
          contentClassName="w-72"
          trigger={
            <Button type="button" variant="outline" size="sm" className="w-fit">
              <Plus />
              Agregar opción
              <ChevronDown className="opacity-60" />
            </Button>
          }
        />
      )}
    </fieldset>
  )
}
