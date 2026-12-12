import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import writeXlsxFile from 'write-excel-file/node'
import {
  InvalidSpreadsheetFileError,
  TableLimitError,
  UnsupportedFileError,
} from '../../../src/modules/imports/table'
import {
  decodeText,
  detectDelimiter,
  parseCsv,
  toCsv,
} from '../../../src/modules/imports/table/csv'
import { detectFormat, parseTable } from '../../../src/modules/imports/table/index'
import { inspectXlsx } from '../../../src/modules/imports/table/xlsx'

const enc = (s: string) => new TextEncoder().encode(s)
const limits = { maxRows: 100, maxColumns: 10 }

describe('detección del tipo por CONTENIDO', () => {
  it('xlsx por la firma zip; CSV si es texto', () => {
    expect(detectFormat(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]))).toBe('xlsx')
    expect(detectFormat(enc('Nombre;Celular\nAna;300'))).toBe('csv')
  })

  it('rechaza Excel antiguo, PDF, imágenes, binarios y vacíos aunque se llamen .csv', () => {
    expect(() => detectFormat(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1]))).toThrow(/\.xls/)
    expect(() => detectFormat(enc('%PDF-1.7 ...'))).toThrow(UnsupportedFileError)
    expect(() => detectFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrow(
      UnsupportedFileError,
    )
    expect(() => detectFormat(new Uint8Array([65, 0, 66, 67]))).toThrow(UnsupportedFileError)
    expect(() => detectFormat(new Uint8Array())).toThrow(/vacío/)
  })
})

describe('CSV', () => {
  it('detecta el separador (coma, punto y coma, tabulador)', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';')
    expect(detectDelimiter('a,b,c')).toBe(',')
    expect(detectDelimiter('a\tb\tc')).toBe('\t')
    expect(detectDelimiter('"a;b",c,d')).toBe(',')
  })

  it('comillas RFC 4180, saltos de línea dentro de comillas y CRLF', () => {
    const rows = parseCsv(
      'Título,Notas\r\n"Casa ""linda""","línea 1\nlínea 2"\r\nLote,x\r\n',
      limits,
    )
    expect(rows).toEqual([
      ['Título', 'Notas'],
      ['Casa "linda"', 'línea 1\nlínea 2'],
      ['Lote', 'x'],
    ])
  })

  it('UTF-8 con BOM, Windows-1252 (Excel en español) y UTF-16', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc('Año')]))).toBe('Año')
    expect(decodeText(new Uint8Array([0x41, 0xf1, 0x6f]))).toBe('Año')
    const utf16 = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0xf1, 0x00])
    expect(decodeText(utf16)).toBe('Añ')
  })

  it('corta al superar filas o columnas', () => {
    expect(() => parseCsv('a\n1\n2\n3', { maxRows: 2, maxColumns: 5 })).toThrow(TableLimitError)
    expect(() => parseCsv('a,b,c', { maxRows: 5, maxColumns: 2 })).toThrow(TableLimitError)
  })

  it('al descargar, neutraliza fórmulas (= + - @) y protege comillas y separadores', () => {
    const csv = toCsv([
      ['Fila', 'Motivo'],
      ['2', '=HYPERLINK("http://malo")'],
      ['3', '+57 300'],
      ['4', '-1+1'],
      ['5', '@SUM(A1)'],
      ['6', 'normal; con separador'],
    ])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain(`2;"'=HYPERLINK(""http://malo"")"`)
    expect(csv).toContain("3;'+57 300")
    expect(csv).toContain("4;'-1+1")
    expect(csv).toContain("5;'@SUM(A1)")
    expect(csv).toContain('6;"normal; con separador"')
  })
})

describe('tabla del archivo', () => {
  it('encabezados + filas de datos sin filas vacías, con su número de fila', async () => {
    const t = await parseTable(enc('\nNombre;Celular\nAna;3001112233\n;\nLuis;3002223344\n'), 'csv')
    expect(t.headers).toEqual(['Nombre', 'Celular'])
    expect(t.rows).toEqual([
      { row: 3, cells: ['Ana', '3001112233'] },
      { row: 5, cells: ['Luis', '3002223344'] },
    ])
  })

  it('sin filas de datos → error claro', async () => {
    await expect(parseTable(enc('Nombre;Celular\n'), 'csv')).rejects.toThrow(/filas de datos/)
  })

  it('más de 20.000 filas de datos → error de límite', async () => {
    const body = `Nombre\n${'x\n'.repeat(20_001)}`
    await expect(parseTable(enc(body), 'csv')).rejects.toThrow(TableLimitError)
  })
})

describe('Excel .xlsx', () => {
  it('lee la primera hoja como texto (números sin miles, fechas AAAA-MM-DD, booleanos Sí/No)', async () => {
    const file = await writeXlsxFile([
      {
        sheet: 'Datos',
        data: [
          ['Título', 'Precio', 'Destacada', 'Fecha'],
          ['Casa', 450_000_000, true, new Date(Date.UTC(2026, 0, 15))],
        ],
        dateFormat: 'yyyy-mm-dd',
      },
      { sheet: 'Otra', data: [['no se lee']] },
    ]).toBuffer()
    const t = await parseTable(new Uint8Array(file), detectFormat(new Uint8Array(file)))
    expect(t.headers).toEqual(['Título', 'Precio', 'Destacada', 'Fecha'])
    expect(t.rows[0]?.cells).toEqual(['Casa', '450000000', 'Sí', '2026-01-15'])
  })

  it('las fórmulas NUNCA se evalúan: se toma el valor guardado o el libro se rechaza', async () => {
    const file = await writeXlsxFile([
      {
        sheet: 'Datos',
        data: [['Título'], [{ type: 'Formula', value: 'CONCATENATE("A","B")' }]],
      },
    ]).toBuffer()
    // Sin valor guardado por Excel no hay nada que leer: no se calcula.
    const parsed = parseTable(new Uint8Array(file), 'xlsx').then(
      (t) => t.rows.map((r) => r.cells[0]),
      (e: Error) => e.name,
    )
    const result = await parsed
    expect(result === 'InvalidSpreadsheetFileError' || !String(result).includes('AB')).toBe(true)
  })

  it('un .zip que no es un libro de Excel se rechaza', () => {
    const zip = zipSync({ 'hola.txt': enc('hola') })
    expect(() => inspectXlsx(zip)).toThrow(InvalidSpreadsheetFileError)
  })

  it('bomba zip: un tamaño descomprimido declarado enorme se rechaza sin descomprimir', () => {
    const zip = zipSync({ 'xl/workbook.xml': enc('<workbook/>'), 'xl/s.xml': enc('<a/>') })
    // Falsea el tamaño descomprimido del índice central (firma PK\x01\x02, desplazamiento 24).
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    for (let i = 0; i + 4 < zip.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 300 * 1024 * 1024, true)
    }
    expect(() => inspectXlsx(zip)).toThrow(/demasiado grande/)
  })
})
