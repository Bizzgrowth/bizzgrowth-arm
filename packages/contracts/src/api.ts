import { z } from 'zod'

/** Respuesta exitosa uniforme de la API: `{ success: true, data }`. */
export const apiOkSchema = <T extends z.ZodType>(data: T): z.ZodType<ApiOk<z.infer<T>>> =>
  z.object({ success: z.literal(true), data }) as unknown as z.ZodType<ApiOk<z.infer<T>>>

export type ApiOk<T> = { success: true; data: T }

/** Error uniforme de la API: `{ success: false, error: { code, message, details? } }`. */
export const apiErrorSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
})

export type ApiError = z.infer<typeof apiErrorSchema>

export const ok = <T>(data: T): ApiOk<T> => ({ success: true, data })

export const fail = (code: string, message: string, details?: unknown): ApiError => ({
  success: false,
  error: details === undefined ? { code, message } : { code, message, details },
})
