import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { contentTypeOf, isSafeKey } from './files'
import type { StorageService } from './index'

/**
 * Driver local: escribe en `root` (volumen Docker) y publica en `<publicUrl>/<clave>`
 * (por defecto `/media/<clave>`, servido por `GET /media/*` de la API; el proxy web reenvía
 * `/api/media/*` o `/media/*`). Protegido contra path traversal: toda ruta resuelta debe
 * quedar dentro de `root`.
 */
export function createLocalStorage(opts: { root: string; publicUrl: string }): StorageService {
  const root = path.resolve(opts.root)
  const base = opts.publicUrl.replace(/\/+$/, '')

  const resolve = (key: string): string => {
    if (!isSafeKey(key)) throw new Error(`Clave de almacenamiento inválida: ${key}`)
    const full = path.resolve(root, key)
    if (!full.startsWith(`${root}${path.sep}`)) throw new Error('Ruta fuera del almacenamiento')
    return full
  }

  const statFile = async (key: string) => {
    if (!isSafeKey(key)) return null
    try {
      const st = await stat(resolve(key))
      return st.isFile() ? st : null
    } catch {
      return null
    }
  }

  return {
    driver: 'local',
    configured: true,
    localRoot: root,
    async put(key, body, contentType) {
      const full = resolve(key)
      await mkdir(path.dirname(full), { recursive: true })
      await writeFile(full, body, { flag: 'wx' })
      return { key, url: `${base}/${key}`, size: body.byteLength, contentType }
    },
    async putFile(key, filePath, contentType, putOpts = {}) {
      const full = resolve(key)
      await mkdir(path.dirname(full), { recursive: true })
      if (putOpts.move) {
        try {
          await rename(filePath, full)
        } catch (err) {
          // Otro sistema de archivos (EXDEV): copiar y borrar el origen.
          if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
          await copyFile(filePath, full)
          await rm(filePath, { force: true })
        }
      } else {
        await copyFile(filePath, full)
      }
      const st = await stat(full)
      return { key, url: `${base}/${key}`, size: st.size, contentType }
    },
    async delete(key) {
      await rm(resolve(key), { force: true })
    },
    async deletePrefix(prefix) {
      // `resolve` exige una clave segura dentro de `root`: nunca borra la raíz ni sale de ella.
      await rm(resolve(prefix), { recursive: true, force: true })
    },
    async listFolders(prefix, limit) {
      const dir = prefix === '' ? root : resolve(prefix)
      try {
        const entries = await readdir(dir, { withFileTypes: true })
        return entries
          .filter((e) => e.isDirectory() && isSafeKey(e.name))
          .map((e) => e.name)
          .slice(0, limit)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw err
      }
    },
    urlFor: (key) => `${base}/${key}`,
    keyFromUrl(url) {
      // Acepta la URL tal como se guardó (`/media/x`), con el prefijo del proxy (`/api/media/x`)
      // o absoluta (`https://dominio/api/media/x`).
      let pathname = url
      try {
        pathname = new URL(url, 'http://local').pathname
      } catch {
        return null
      }
      const prefixes = [base, `/api${base}`]
      for (const p of prefixes) {
        if (p && pathname.startsWith(`${p}/`)) {
          const key = decodeURIComponent(pathname.slice(p.length + 1))
          return isSafeKey(key) ? key : null
        }
      }
      return null
    },
    async stat(key) {
      const st = await statFile(key)
      return st ? { size: st.size, mtime: st.mtime, contentType: contentTypeOf(key) } : null
    },
    async get(key, range) {
      const st = await statFile(key)
      if (!st) return null
      const full = resolve(key)
      const stream = range
        ? createReadStream(full, { start: range.start, end: range.end })
        : createReadStream(full)
      return { stream, size: st.size, contentType: contentTypeOf(key), mtime: st.mtime }
    },
    async readHead(key, bytes) {
      if (!(await statFile(key))) return null
      const fh = await open(resolve(key), 'r')
      try {
        const buf = Buffer.alloc(bytes)
        const { bytesRead } = await fh.read(buf, 0, bytes, 0)
        return new Uint8Array(buf.subarray(0, bytesRead))
      } finally {
        await fh.close()
      }
    },
    async toLocalFile(key) {
      if (!(await statFile(key))) throw new Error(`Archivo no encontrado: ${key}`)
      // Sin copia: el procesamiento lee directamente del volumen.
      return { path: resolve(key), cleanup: async () => {} }
    },
  }
}
