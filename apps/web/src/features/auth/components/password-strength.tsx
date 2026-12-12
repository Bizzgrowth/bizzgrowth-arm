import {
  checkPasswordRules,
  estimatePasswordStrength,
  PASSWORD_ISSUE_MESSAGES,
  PASSWORD_MIN_LENGTH,
  PASSWORD_SCORE_LABELS,
  type PasswordContext,
  passwordLength,
} from '@inmobiliaria/contracts'
import { m } from 'motion/react'
import { cn } from '@/lib/utils'

/** Puntaje 0–4 (mismas reglas que la API; la lista de comunes solo la conoce la API). */
export function passwordScore(pw: string, ctx?: PasswordContext): number {
  return estimatePasswordStrength(pw, ctx)
}

const COLORS = ['bg-destructive', 'bg-destructive', 'bg-warning', 'bg-success', 'bg-success']

/**
 * Medidor de fortaleza con segmentos animados (scaleX) y consejo concreto. Sin reglas de
 * composición: guía hacia contraseñas largas (frases de paso) como recomienda OWASP/NIST.
 */
export function PasswordStrength({
  password,
  context,
}: {
  password: string
  context?: PasswordContext
}) {
  const score = passwordScore(password, context)
  const issue = password ? checkPasswordRules(password, context) : null
  const length = passwordLength(password)
  const hint =
    issue === 'too_short'
      ? `Faltan ${PASSWORD_MIN_LENGTH - length} caracteres. Una frase de varias palabras es fácil de recordar y segura.`
      : issue
        ? PASSWORD_ISSUE_MESSAGES[issue]
        : null
  return (
    <div className="grid gap-1.5" aria-live="polite">
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-1 overflow-hidden rounded-full bg-muted">
            <m.div
              className={cn('h-full origin-left rounded-full', COLORS[score])}
              initial={false}
              animate={{ scaleX: i < score ? 1 : 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32, delay: i * 0.04 }}
            />
          </div>
        ))}
      </div>
      {password ? (
        <p className="text-muted-foreground text-xs">
          Seguridad:{' '}
          <span className="font-medium text-foreground">{PASSWORD_SCORE_LABELS[score]}</span>
          {hint ? <span className="block">{hint}</span> : null}
        </p>
      ) : (
        <p className="text-muted-foreground text-xs">
          Mínimo {PASSWORD_MIN_LENGTH} caracteres. No necesitas símbolos: mejor una frase larga que
          no uses en otros sitios.
        </p>
      )}
    </div>
  )
}
