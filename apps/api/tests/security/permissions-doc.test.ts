import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DOC_END,
  DOC_START,
  renderPermissionsDoc,
  replaceGeneratedBlock,
} from '../../src/security/permissions-doc'

/*
 * docs/seguridad/PERMISOS.md lleva las tablas GENERADAS desde la matriz de contracts. Si alguien
 * cambia un permiso o una ruta sin regenerar el documento, esta prueba falla.
 * Regenerar: `WRITE_PERMISOS_DOC=1 npx vitest run tests/security/permissions-doc.test.ts`.
 */
const DOC = fileURLToPath(new URL('../../../../docs/seguridad/PERMISOS.md', import.meta.url))

describe('docs/seguridad/PERMISOS.md', () => {
  it('las tablas del documento coinciden con la matriz de contracts', () => {
    const doc = readFileSync(DOC, 'utf8')
    const generated = renderPermissionsDoc()
    if (process.env.WRITE_PERMISOS_DOC === '1') {
      writeFileSync(DOC, replaceGeneratedBlock(doc, generated))
      return
    }
    const a = doc.indexOf(DOC_START)
    const b = doc.indexOf(DOC_END)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(doc.slice(a, b + DOC_END.length)).toBe(generated)
  })
})
