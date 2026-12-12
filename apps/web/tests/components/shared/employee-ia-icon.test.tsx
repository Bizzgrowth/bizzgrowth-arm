import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EmployeeIaIcon, EmployeeIaPausedIcon } from '@/components/shared/employee-ia-icon'

const SRC = join(__dirname, '..', '..', '..', 'src')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('el Empleado IA no es un robot', () => {
  it('ninguna pantalla importa Bot/BotOff/BotMessageSquare de lucide (se usa EmployeeIaIcon)', () => {
    const offenders = files(SRC).filter((f) =>
      /import\s*\{[^}]*\bBot(Off|MessageSquare)?\b[^}]*\}\s*from\s*'lucide-react'/.test(
        readFileSync(f, 'utf8'),
      ),
    )
    expect(offenders).toEqual([])
  })

  it('el ícono y su variante en pausa son SVG con las props de lucide', () => {
    const { container } = render(
      <>
        <EmployeeIaIcon className="size-4" aria-label="activo" />
        <EmployeeIaPausedIcon className="size-4" aria-label="en pausa" />
      </>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(2)
    expect(container.querySelector('svg.size-4')).not.toBeNull()
  })
})
