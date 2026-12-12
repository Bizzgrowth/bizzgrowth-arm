import type { KnowledgeMatch } from '@inmobiliaria/contracts'
import { type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'

/*
 * Búsqueda HÍBRIDA del Conocimiento (RAG): por SIGNIFICADO (pgvector, distancia coseno
 * sobre `document_chunks.embedding`, con el umbral de la precisión) y por PALABRAS (texto completo
 * de PostgreSQL, `to_tsvector('spanish', content)` con índice GIN, consulta OR de las palabras de
 * la pregunta, ordenada por `ts_rank_cd`). Las dos listas se fusionan con RRF (Reciprocal Rank
 * Fusion, k = 60): `score = Σ 1 / (60 + puesto)`; lo que aparece en ambas sube.
 *
 *  - Solo documentos `ready`, del tenant (RLS + filtro explícito) y visibles para el Empleado IA.
 *  - Precisión ESTRICTA: solo entra lo que también pasa el umbral por significado (las palabras
 *    solo reordenan). Normal/amplia: también lo que solo coincide por palabras (términos exactos:
 *    «mascotas», «depósito», un código) que el vector no ve.
 *  - Sin vector (el servicio de embeddings falló) queda la búsqueda por palabras: la IA no se
 *    queda sin conocimiento por una caída del proveedor (salvo en precisión estricta).
 * Los textos que llegan aquí son de la inmobiliaria; las palabras de la pregunta se pasan como
 * parámetro (nunca como SQL).
 */

/** Constante de RRF (la de la literatura; aplana las diferencias de los primeros puestos). */
export const RRF_K = 60
/** Candidatos de cada lista antes de fusionar (por cada fragmento pedido). */
const CANDIDATES_PER_RESULT = 4
const MAX_TERMS = 24

export interface HybridRow {
  document_id: string
  filename: string
  content: string
  similarity: number
  match: KnowledgeMatch
}

/** Palabras de la consulta (≥ 3 letras o cifras, sin repetir) unidas con `or` para `websearch`. */
export function orQuery(query: string): string {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  return [...new Set(words)].slice(0, MAX_TERMS).join(' or ')
}

export async function hybridSearch(
  tx: Tx,
  a: {
    tenantId: string
    query: string
    /** null = sin embedding (solo palabras). */
    vector: number[] | null
    threshold: number
    topK: number
    /** Admite lo que solo coincide por palabras (precisión normal o amplia). */
    allowTextOnly: boolean
  },
): Promise<HybridRow[]> {
  const terms = orQuery(a.query)
  if (!a.vector && (!terms || !a.allowTextOnly)) return []
  const candidates = a.topK * CANDIDATES_PER_RESULT
  const vec = a.vector ? `[${a.vector.join(',')}]` : null
  const scope: SQL = sql`dc.tenant_id = ${a.tenantId}::uuid and d.tenant_id = ${a.tenantId}::uuid
        and d.status = 'ready' and d.visible_to_bot`
  const distance = vec ? sql`(dc.embedding operator(public.<=>) ${vec}::public.vector)` : null
  const tsv = sql`to_tsvector('spanish'::regconfig, dc.content)`
  const tsq = sql`websearch_to_tsquery('spanish'::regconfig, ${terms})`
  const vecCte = distance
    ? sql`select dc.id, row_number() over (order by ${distance}) as rnk
            from public.document_chunks dc join public.documents d on d.id = dc.document_id
           where ${scope} and 1 - ${distance} > ${a.threshold}::float8
           order by ${distance} limit ${candidates}`
    : sql`select null::uuid as id, null::bigint as rnk where false`
  const txtCte = terms
    ? sql`select dc.id, row_number() over (order by ts_rank_cd(${tsv}, ${tsq}) desc) as rnk
            from public.document_chunks dc join public.documents d on d.id = dc.document_id
           where ${scope} and ${tsv} @@ ${tsq}
           order by ts_rank_cd(${tsv}, ${tsq}) desc limit ${candidates}`
    : sql`select null::uuid as id, null::bigint as rnk where false`
  const similarity = distance ? sql`1 - ${distance}` : sql`0::float8`
  const rows = await tx.execute<{
    document_id: string
    filename: string
    content: string
    similarity: number
    vrank: number | null
    trank: number | null
  }>(sql`
    with vec as (${vecCte}), txt as (${txtCte}),
    fused as (
      select coalesce(vec.id, txt.id) as id, vec.rnk as vrank, txt.rnk as trank,
             coalesce(1.0 / (${RRF_K}::int + vec.rnk), 0) + coalesce(1.0 / (${RRF_K}::int + txt.rnk), 0) as score
        from vec full outer join txt on txt.id = vec.id
    )
    select dc.document_id, d.filename, dc.content, ${similarity} as similarity, f.vrank, f.trank
      from fused f
      join public.document_chunks dc on dc.id = f.id
      join public.documents d on d.id = dc.document_id
     where ${scope} and (${a.allowTextOnly}::boolean or f.vrank is not null)
     order by f.score desc, similarity desc, dc.chunk_index
     limit ${a.topK}`)
  return [...rows].map((r) => ({
    document_id: r.document_id,
    filename: r.filename,
    content: r.content,
    similarity: Number(r.similarity),
    match: r.vrank !== null && r.trank !== null ? 'both' : r.vrank !== null ? 'vector' : 'text',
  }))
}
