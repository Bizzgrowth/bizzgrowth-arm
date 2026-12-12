/** Usuarios EXTRA del stack E2E (los crea `platform-seed.ts`; las pruebas los usan). */
export const E2E_EXTRA = {
  password: 'Plataforma123!E2e',
  platform: {
    name: 'Plataforma E2E',
    slug: 'plataforma-e2e',
    email: 'superadmin@plataforma-e2e.test',
    fullName: 'Superadministrador E2E',
  },
  newTenant: {
    name: 'Nueva Inmobiliaria E2E',
    slug: 'nueva-inmobiliaria-e2e',
    email: 'admin@nueva-inmobiliaria-e2e.test',
    fullName: 'Administradora Nueva',
    /** WhatsApp público. */
    whatsapp: '+573009998877',
  },
} as const
