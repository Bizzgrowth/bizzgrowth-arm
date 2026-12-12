// Tipos de la moderación de anuncios con IA (`POST /moderate-listing` del servicio de IA).

/** Anuncio a revisar (solo texto y cifras; nunca fotos ni datos personales). */
export interface ListingModerationRequest {
  title: string
  description: string | null
  amenities: string[]
  property_type: string
  operation_type: string
  price: number
  rent_price: number | null
  currency: string
  city: string
  total_area: number | null
  built_area: number | null
  bedrooms: number | null
  bathrooms: number | null
}

export interface ListingModerationResult {
  /** `ok` publicable · `review` dudoso (revisión humana) · `block` claramente inaceptable. */
  verdict: 'ok' | 'review' | 'block'
  /** Motivos en español (máx. 5). */
  reasons: string[]
  categories: string[]
}
