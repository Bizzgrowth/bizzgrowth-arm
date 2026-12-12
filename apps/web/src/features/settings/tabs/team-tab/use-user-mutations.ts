import {
  type Paginated,
  type User,
  type UserRole,
  userInviteResultSchema,
  userSchema,
} from '@inmobiliaria/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import { settingsKeys } from '../../keys'
import { usersQuery } from '../../queries'

export const listKey = usersQuery.queryKey

export function useUserMutations() {
  const qc = useQueryClient()
  const replace = (user: User) => {
    qc.setQueryData<Paginated<User>>(listKey, (page) =>
      page ? { ...page, items: page.items.map((u) => (u.id === user.id ? user : u)) } : page,
    )
    void qc.invalidateQueries({ queryKey: settingsKeys.users.all, refetchType: 'none' })
  }

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: UserRole }) =>
      api.patch(`/v1/users/${id}`, { role }, { schema: userSchema }),
    meta: { successMessage: 'Rol actualizado' },
    onMutate: async ({ id, role }) => {
      await qc.cancelQueries({ queryKey: listKey })
      const previous = qc.getQueryData<Paginated<User>>(listKey)
      qc.setQueryData<Paginated<User>>(listKey, (page) =>
        page ? { ...page, items: page.items.map((u) => (u.id === id ? { ...u, role } : u)) } : page,
      )
      return { previous }
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(listKey, ctx.previous)
    },
    onSuccess: replace,
  })

  const deactivate = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/users/${id}/deactivate`, undefined, { schema: userSchema }),
    meta: { successMessage: 'Usuario desactivado. Sus sesiones se cerraron' },
    onSuccess: replace,
  })

  const activate = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/users/${id}/activate`, undefined, { schema: userSchema }),
    meta: { successMessage: 'Usuario reactivado' },
    onSuccess: replace,
  })

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/users/${id}`),
    meta: { successMessage: 'Usuario eliminado' },
    onSuccess: (_d, id) => {
      qc.setQueryData<Paginated<User>>(listKey, (page) =>
        page
          ? { ...page, items: page.items.filter((u) => u.id !== id), total: page.total - 1 }
          : page,
      )
    },
  })

  const resend = useMutation({
    mutationFn: (id: string) =>
      api.post(`/v1/users/${id}/resend-invite`, undefined, { schema: userInviteResultSchema }),
  })

  return { changeRole, deactivate, activate, remove, resend, replace }
}
