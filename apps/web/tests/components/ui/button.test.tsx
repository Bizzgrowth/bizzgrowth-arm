import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '../../../src/components/ui/button'

describe('Button', () => {
  it('es un botón tipo "button" por defecto y dispara onClick', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Guardar</Button>)
    const btn = screen.getByRole('button', { name: 'Guardar' })
    expect(btn.getAttribute('type')).toBe('button')
    await userEvent.click(btn)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('respeta type="submit"', () => {
    render(<Button type="submit">Enviar</Button>)
    expect(screen.getByRole('button').getAttribute('type')).toBe('submit')
  })

  it('en carga queda deshabilitado, marca aria-busy y no dispara clics', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Guardar
      </Button>,
    )
    const btn = screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(btn.getAttribute('aria-busy')).toBe('true')
    expect(btn.querySelector('svg.animate-spin')).not.toBeNull()
    await userEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('aplica variantes y tamaños', () => {
    render(
      <Button variant="destructive" size="sm">
        Borrar
      </Button>,
    )
    const cls = screen.getByRole('button').className
    expect(cls).toContain('bg-destructive')
    expect(cls).toContain('h-8')
    // "press" animado y respeto a movimiento reducido
    expect(cls).toContain('active:scale-[0.97]')
    expect(cls).toContain('motion-reduce:active:scale-100')
  })

  it('con asChild renderiza el hijo (enlace) con los estilos del botón', () => {
    render(
      <Button asChild variant="outline">
        <a href="/x">Ir</a>
      </Button>,
    )
    const link = screen.getByRole('link', { name: 'Ir' })
    expect(link.tagName).toBe('A')
    expect(link.className).toContain('border-input')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('className del consumidor prevalece sobre la variante (tailwind-merge)', () => {
    render(<Button className="h-12">Alto</Button>)
    const cls = screen.getByRole('button').className
    expect(cls).toContain('h-12')
    expect(cls).not.toContain('h-10')
  })
})
