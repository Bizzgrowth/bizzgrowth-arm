import type { AppDeps } from '../../context'
import type { NotifierDeps } from '../../modules/messaging/notifier'

// Dependencias y unidades de tiempo comunes a las automatizaciones programadas.

export type JobDeps = NotifierDeps & Pick<AppDeps, 'storage' | 'dbs'>

export const MIN = 60_000
export const HOUR = 60 * MIN
