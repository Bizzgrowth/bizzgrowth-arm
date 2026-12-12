import { Check, Keyboard, Monitor, Moon, PanelLeft, SunMedium } from 'lucide-react'
import type { SectionProps } from '@/components/shared/sectioned-page'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { SettingsSection } from '@/features/settings/components/settings-section'
import { MOD_KEY } from '@/features/shell/shortcuts'
import { setShortcutsOpen } from '@/features/shell/shortcuts-dialog'
import { useSidebarCollapsed } from '@/features/shell/use-sidebar-state'
import { type Theme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const THEMES: { value: Theme; label: string; hint: string; icon: typeof SunMedium }[] = [
  { value: 'light', label: 'Claro', hint: 'Fondo luminoso', icon: SunMedium },
  { value: 'dark', label: 'Oscuro', hint: 'Descansa la vista', icon: Moon },
  { value: 'system', label: 'Sistema', hint: 'Igual que tu equipo', icon: Monitor },
]

/** Media miniatura de la interfaz (CSS puro, sin imágenes). */
function ThemePane({ dark, split = false }: { dark: boolean; split?: boolean }) {
  return (
    <div
      className={cn(
        'flex h-full flex-1 gap-1.5 p-2',
        dark ? 'bg-[#141a26]' : 'bg-[#f6f8fc]',
        split && !dark && 'pr-0',
        split && dark && 'pl-0',
      )}
    >
      <div
        className={cn(
          'grid w-6 shrink-0 content-start gap-1 rounded-md p-1',
          dark ? 'bg-[#1b2232]' : 'bg-white',
        )}
      >
        <span className="h-1.5 rounded-full bg-[#3f639c]" />
        <span className={cn('h-1 rounded-full', dark ? 'bg-white/15' : 'bg-[#dfe5ef]')} />
        <span className={cn('h-1 rounded-full', dark ? 'bg-white/15' : 'bg-[#dfe5ef]')} />
      </div>
      <div className="grid flex-1 content-start gap-1.5">
        <span className={cn('h-2 w-2/3 rounded-full', dark ? 'bg-white/30' : 'bg-[#c9d2e0]')} />
        <div
          className={cn(
            'grid h-9 gap-1 rounded-md p-1.5',
            dark ? 'bg-[#1b2232]' : 'bg-white shadow-xs',
          )}
        >
          <span className={cn('h-1 w-1/2 rounded-full', dark ? 'bg-white/20' : 'bg-[#dfe5ef]')} />
          <span className="h-1.5 w-1/3 rounded-full bg-[#62b995]" />
        </div>
      </div>
    </div>
  )
}

/** Miniatura de la interfaz en claro, oscuro o ambos (sistema). */
function ThemePreview({ mode }: { mode: Theme }) {
  return (
    <div className="flex h-20 overflow-hidden rounded-lg border" aria-hidden="true">
      {mode !== 'dark' && <ThemePane dark={false} split={mode === 'system'} />}
      {mode !== 'light' && <ThemePane dark split={mode === 'system'} />}
    </div>
  )
}

/** Mi cuenta › Preferencias: apariencia, menú lateral y atajos (se guardan en este dispositivo). */
export default function PreferencesTab(_props: SectionProps) {
  const { theme, setTheme } = useTheme()
  const { collapsed, setCollapsed } = useSidebarCollapsed()

  return (
    <div className="grid max-w-3xl gap-6">
      <SettingsSection
        title="Apariencia"
        description="Elige cómo se ve Bizzgrowth ARM. Se guarda en este navegador."
      >
        <div role="radiogroup" aria-label="Tema" className="grid gap-3 sm:grid-cols-3">
          {THEMES.map((t) => {
            const selected = theme === t.value
            return (
              // biome-ignore lint/a11y/useSemanticElements: tarjeta seleccionable con vista previa
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setTheme(t.value, {
                    origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
                  })
                }}
                className={cn(
                  'group relative grid gap-2.5 rounded-xl border bg-card p-2.5 text-left outline-none',
                  'transition-[translate,box-shadow,border-color] duration-200 ease-(--ease-out-expo) hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-md motion-reduce:hover:translate-y-0',
                  'focus-visible:ring-[3px] focus-visible:ring-ring/35',
                  selected && 'border-primary ring-2 ring-primary/20 hover:border-primary',
                )}
              >
                <ThemePreview mode={t.value} />
                <span className="flex items-center gap-2 px-0.5">
                  <t.icon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="grid flex-1 leading-tight">
                    <span className="font-medium text-sm">{t.label}</span>
                    <span className="text-muted-foreground text-xs">{t.hint}</span>
                  </span>
                  <span
                    className={cn(
                      'grid size-5 place-items-center rounded-full border transition-[border-color,background-color,scale] duration-200 ease-(--ease-spring)',
                      selected
                        ? 'scale-100 border-primary bg-primary text-primary-foreground'
                        : 'scale-90 border-input',
                    )}
                    aria-hidden="true"
                  >
                    {selected && <Check className="size-3" strokeWidth={3} />}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        title="Menú lateral"
        description="En pantallas grandes puedes dejar solo los iconos para ganar espacio."
      >
        <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/30 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
              <PanelLeft className="size-4" aria-hidden="true" />
            </span>
            <div className="grid gap-0.5">
              <Label htmlFor="pref-sidebar-collapsed">Mostrar el menú contraído</Label>
              <p className="flex items-center gap-1 text-muted-foreground text-xs">
                También con <Kbd>{MOD_KEY}</Kbd>
                <Kbd>B</Kbd>
              </p>
            </div>
          </div>
          <Switch
            id="pref-sidebar-collapsed"
            checked={collapsed}
            onCheckedChange={(c) => setCollapsed(c === true)}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Atajos de teclado"
        description="Busca, navega y abre secciones sin soltar el teclado."
        actions={
          <Button variant="outline" onClick={() => setShortcutsOpen(true)}>
            <Keyboard />
            Ver atajos
          </Button>
        }
      >
        <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-sm">
          Pulsa <Kbd>?</Kbd> en cualquier pantalla para verlos, o <Kbd>{MOD_KEY}</Kbd>
          <Kbd>K</Kbd> para buscar.
        </p>
      </SettingsSection>
    </div>
  )
}
