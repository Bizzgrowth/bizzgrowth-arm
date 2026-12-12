import type { DataImport, ImportEntity, ImportPreview } from '@inmobiliaria/contracts'
import { expect } from 'vitest'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import type { TestApp } from '../../../src/integrations/testing'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import type { Client } from '../../support/int-app'

/* (Solo pruebas) Ayudantes de la importación masiva. */

export function csvFile(rows: string[][], name = 'datos.csv'): File {
  const text = rows
    .map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(';'))
    .join('\n')
  return new File([text], name, { type: 'text/csv' })
}

export async function upload(c: Client, entity: ImportEntity | string, file: File) {
  const form = new FormData()
  form.set('entity', entity)
  form.set('file', file)
  return c.call<DataImport>('POST', '/v1/imports', { form })
}

export async function uploadOk(c: Client, entity: ImportEntity, file: File): Promise<DataImport> {
  const res = await upload(c, entity, file)
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.data
}

export async function preview(c: Client, imp: DataImport) {
  return c.post<ImportPreview>(`/v1/imports/${imp.id}/preview`, { mapping: imp.mapping })
}

export async function confirm(c: Client, imp: DataImport, extra: Record<string, unknown> = {}) {
  return c.post<DataImport>(`/v1/imports/${imp.id}/confirm`, { mapping: imp.mapping, ...extra })
}

/** Despacha el outbox (encola `data-import`) y ejecuta los trabajos de importación pendientes. */
export async function pump(t: TestApp) {
  t.clock.set(new Date(Date.now() + 1000))
  await dispatchOutbox(t.deps, { limit: 200 })
  await t.queue.runAll((n) => n === JOB_NAMES.dataImport)
  t.clock.set(new Date(Date.now() + 2000))
  await dispatchOutbox(t.deps, { limit: 200 })
}

/** Sube, confirma y procesa; devuelve la importación terminada. */
export async function importAll(
  t: TestApp,
  c: Client,
  entity: ImportEntity,
  file: File,
  extra: Record<string, unknown> = {},
): Promise<DataImport> {
  const imp = await uploadOk(c, entity, file)
  const conf = await confirm(c, imp, extra)
  expect(conf.status, JSON.stringify(conf.body)).toBe(202)
  await pump(t)
  const done = await c.get<DataImport>(`/v1/imports/${imp.id}`)
  return done.body.data
}
