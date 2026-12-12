import type { Permission, UserRole } from '@inmobiliaria/contracts'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAssistantState, resetAssistantStore } from '../../../src/features/assistant/store'
import { renderPanel } from '../../support/assistant'

/*
 * Paridad de permisos: sin `dashboard:chat` no hay burbuja, ni atajo (la API respondería 404).
 * Hoy los tres roles lo tienen; se simula un rol sin él.
 */
vi.mock('@inmobiliaria/contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@inmobiliaria/contracts')>()
  return {
    ...actual,
    roleHasPermission: (role: UserRole, permission: Permission) =>
      permission === 'dashboard:chat' ? false : actual.roleHasPermission(role, permission),
  }
})

beforeEach(() => {
  localStorage.clear()
  resetAssistantStore()
})

describe('Asistente IA sin permiso dashboard:chat', () => {
  it('no muestra la burbuja y Ctrl/⌘ + J no lo abre', async () => {
    await renderPanel('agent')
    expect(screen.queryByRole('button', { name: /asistente IA/ })).toBeNull()
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true })
    expect(getAssistantState().open).toBe(false)
    expect(document.getElementById('asistente-ia')).toBeNull()
    expect(document.documentElement.dataset.assistant).toBeUndefined()
  })
})
