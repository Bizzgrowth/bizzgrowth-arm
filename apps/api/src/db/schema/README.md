# db/schema

Esquema Drizzle, un archivo por dominio (`tenants.ts`, `properties.ts`, `leads.ts`,
`appointments.ts`, `documents.ts`, `whatsapp.ts`, `monitor.ts`, `auth.ts`,
`catalog.ts`). `index.ts` reexporta todo (lo leen drizzle-kit y el cliente).

Reglas: toda tabla de negocio lleva `tenant_id` + RLS (en la migración SQL, ver
`docs/arquitectura/BASE-DE-DATOS.md`); dinero `numeric(15,2)`; fechas `timestamptz`;
CHECK construidos desde `packages/contracts/src/enums.ts` (importado como `@inmobiliaria/contracts`).
