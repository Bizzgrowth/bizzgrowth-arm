import { PublicCatalogView } from '@/features/public-catalog/catalog-route'
import { setUrlCatalogSearch, useUrlCatalogSearch } from '../search-store'

/** `/p/:slug` en la entrada pública: filtros en la URL sin router. */
export default function CatalogPageFromUrl({ slug }: { slug: string }) {
  const search = useUrlCatalogSearch()
  return <PublicCatalogView slug={slug} search={search} onSearchChange={setUrlCatalogSearch} />
}
