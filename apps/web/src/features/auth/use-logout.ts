import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { queryKeys } from '@/lib/query-keys'
import { toast } from '@/lib/toast'
import { authClient, authErrorMessage } from './auth-client'

/** Cierra sesión: invalida la cookie en la API, limpia la caché de datos y va a /login. */
export function useLogout() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    meta: { silentError: true },
    mutationFn: async () => {
      const { error } = await authClient.signOut()
      if (error) throw new Error(authErrorMessage(error))
    },
    onSuccess: async () => {
      // Primero salir del panel y después vaciar la caché: si se vacía con la página montada,
      // sus consultas se vuelven a pedir ya sin sesión (401 en la consola).
      queryClient.setQueryData(queryKeys.session, null)
      await navigate({ to: '/login', replace: true })
      queryClient.clear()
      queryClient.setQueryData(queryKeys.session, null)
      toast.success('Sesión cerrada')
    },
    onError: (e) => toast.error(e.message),
  })
}
