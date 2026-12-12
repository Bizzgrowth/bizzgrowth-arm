# Videos de ejemplo de las propiedades (datos demo)

Se cargan con `npm run dev:demo-videos` (script `scripts/demo-videos.mjs`), con el stack de desarrollo arriba y el seed cargado. El script descarga los clips del CDN de Mixkit a `.cache/demo-videos/` (ignorado por git), los sube por la API real (`POST /v1/properties/media`), espera el procesamiento del servicio `media` y los asigna a las propiedades del seed. Es idempotente para las propiedades (reemplaza sus videos); los registros de media sin uso los borra el job `media-cleanup` a las 24 h.

## Licencia

- Fuente: Mixkit (https://mixkit.co), "Mixkit Stock Video Free License" (https://mixkit.co/license/#videoFree): uso comercial y personal gratis, **sin atribución**.
- **No es CC0 ni dominio público.** La licencia prohíbe redistribuir los clips tal cual o como archivos sueltos, venderlos o crear un servicio de stock competidor. Por eso **no se versionan en git**: se descargan en cada entorno.
- Los clips son **solo de ejemplo** para la demo: sustitúyelos por videos propios de tu inmobiliaria.
- Verificado: sin personas identificables, sin logotipos ni texto; 720p H.264 sin audio.

## Clips y asignación

| Clave en el script | Propiedad (tenant · código) |
|---|---|
| terraza, fachada | andina-propiedades · PROP-00001 |
| dronCampestre, casaJardin | andina-propiedades · PROP-00002 |
| loft | andina-propiedades · PROP-00003 |
| minimalista, piscinaLujo | andina-propiedades · PROP-00008 |
| piscinaPalmeras | andina-propiedades · PROP-00009 |
| boutique, blanca | caribe-hogar · PROP-00001 |
| casaJardin | caribe-hogar · PROP-00005 |
| piscinaPalmeras | caribe-hogar · PROP-00010 |

## Origen de cada clip

| Archivo | Descripción | Página de origen |
|---|---|---|
| oficina-loft-madera-recorrido-01.mp4 | Loft con mobiliario de madera | https://mixkit.co/free-stock-video/minimalist-room-with-wooden-furniture-3091/ |
| habitacion-con-terraza-vista-ciudad-02.mp4 | Habitación con terraza y vista a la ciudad (recorte 5-25 s) | https://mixkit.co/free-stock-video/interior-of-a-room-with-terrace-4029/ |
| habitacion-minimalista-moderna-03.mp4 | Habitación moderna minimalista | https://mixkit.co/free-stock-video/hotel-room-with-modern-minimalist-style-4488/ |
| habitacion-blanca-lujosa-04.mp4 | Habitación blanca de lujo | https://mixkit.co/free-stock-video/white-luxury-boutique-hotel-room-4046/ |
| piscina-de-lujo-detalle-05.mp4 | Piscina cubierta, detalle | https://mixkit.co/free-stock-video/luxury-swimming-pool-4045/ |
| piscina-azul-con-palmeras-06.mp4 | Piscina con palmeras | https://mixkit.co/free-stock-video/quiet-blue-pool-and-palm-6837/ |
| casa-con-jardin-y-piscina-07.mp4 | Casa con jardín y piscina | https://mixkit.co/free-stock-video/backyard-of-a-large-villa-with-a-garden-and-a-47286/ |
| casa-campestre-dron-olivar-08.mp4 | Toma aérea de casa campestre (recorte 10-30 s) | https://mixkit.co/free-stock-video/aerial-view-of-manor-house-in-a-hilly-orchard-8603/ |
| edificio-apartamentos-fachada-09.mp4 | Fachada de edificio con nubes | https://mixkit.co/free-stock-video/clouds-behind-an-apartment-building-254/ |
| habitacion-boutique-con-terraza-10.mp4 | Habitación boutique con ventanal | https://mixkit.co/free-stock-video/boutique-hotel-room-and-terrace-4047/ |

Nota: el script usa los clips completos (02 y 08 duran 48 s y 51 s en origen); el servicio `media` los optimiza.
