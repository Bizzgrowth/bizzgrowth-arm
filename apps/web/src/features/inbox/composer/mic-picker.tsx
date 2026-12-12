import { Check, Settings2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/**
 * Micrófono a usar: TODOS los dispositivos de entrada del equipo (`enumerateDevices`). La
 * elección se recuerda en el navegador y aplica desde la siguiente grabación.
 */
export function MicPicker({
  devices,
  value,
  onChange,
  compact,
}: {
  devices: MediaDeviceInfo[]
  value: string | null
  onChange: (id: string) => void
  compact?: boolean
}) {
  if (devices.length === 0) return null
  const current = devices.find((d) => d.deviceId === value) ?? devices[0]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Micrófono: ${current?.label || 'predeterminado'}. Cambiar`}
        title="Elegir micrófono"
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Settings2 className="size-4" />
        {!compact && <span className="max-w-40 truncate">{current?.label || 'Micrófono'}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Micrófono</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {devices.map((d, i) => (
          <DropdownMenuItem key={d.deviceId || i} onSelect={() => onChange(d.deviceId)}>
            <span className="min-w-0 flex-1 truncate">{d.label || `Micrófono ${i + 1}`}</span>
            {d.deviceId === current?.deviceId && <Check className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
