import {
  demandReportQuerySchema,
  demandReportSchema,
  teamReportPreviewInputSchema,
  teamReportPreviewSchema,
  teamReportSettingsInputSchema,
  teamReportsViewSchema,
} from '../team-reports'
import { defineRoutes, json } from './types'

/** Avisos al equipo: resumen diario, demanda insatisfecha y cliente caliente. */
export const TEAM_REPORTS_ROUTE_IO = defineRoutes({
  'GET /v1/team-reports/settings': { response: json(teamReportsViewSchema) },
  'PUT /v1/team-reports/settings': {
    body: teamReportSettingsInputSchema,
    response: json(teamReportsViewSchema),
  },
  'POST /v1/team-reports/preview': {
    body: teamReportPreviewInputSchema,
    response: json(teamReportPreviewSchema),
  },
  'GET /v1/team-reports/demand': {
    query: demandReportQuerySchema,
    response: json(demandReportSchema),
  },
})
