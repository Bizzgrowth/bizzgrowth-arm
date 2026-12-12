-- Extensiones requeridas. El runner (src/db/migrate.ts) las crea antes como superusuario
-- (fase bootstrap); aquí quedan con IF NOT EXISTS para documentarlas y para bases
-- gestionadas donde un administrador las haya creado previamente.
--   vector   -> embeddings RAG (document_chunks.embedding, índice HNSW)
--   unaccent -> búsqueda flexible sin tildes (search_properties_flexible)
--   pg_trgm  -> búsquedas aproximadas por texto (API)
--   pgcrypto -> utilidades criptográficas (digest/hmac) en SQL
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
