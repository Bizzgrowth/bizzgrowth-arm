/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `true` activa los mocks de MSW en desarrollo (auth + sesión) sin API real. */
  readonly VITE_USE_MOCKS?: string
  /** Teselas del mapa: plantilla `{z}/{x}/{y}` o TileJSON (vacía = propias `/tiles/v/...`). */
  readonly VITE_MAP_TILES_URL?: string
  /** Glifos del mapa: plantilla con `{fontstack}` y `{range}` (vacía = propios `/tiles/fonts/...`). */
  readonly VITE_MAP_GLYPHS_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
