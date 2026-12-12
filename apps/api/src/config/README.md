# config

Configuración. `env.ts` valida las variables de entorno con Zod al arrancar (fail-fast solo para las
obligatorias del núcleo; las de integraciones son opcionales). `constants.ts` reúne las perillas
internas (tiempos, reintentos, retenciones, límites, calidad de media) que antes eran variables
opcionales: `loadEnv` las mezcla en `deps.env` y las pruebas las cambian con
`loadEnv(fuente, { CONSTANTE: valor })` / `loadTestEnv(env, constantes)`. Tabla de todas las
variables: `docs/arquitectura/VARIABLES.md`.
