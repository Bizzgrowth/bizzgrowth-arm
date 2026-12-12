# components/shared

Componentes compartidos entre features que sí conocen el dominio (cabeceras, estados vacíos, filtros).

| Archivo | Uso |
|---|---|
| `section-placeholder.tsx` | Página provisional de secciones aún no construidas |
| `phone-input.tsx` | Teléfono con indicativo separado (+57 por defecto) → E.164; `formatPhone`, `splitPhone` |
| `currency-input.tsx` | Dinero COP con separadores de miles mientras se escribe (conserva el cursor) |
| `confirm-dialog.tsx` | Confirmación de acciones con motivo opcional/obligatorio |
| `responsive-dialog.tsx` | `ResponsiveDialog` (Dialog en escritorio, Drawer vaul en móvil) y `useIsMobile()` |
| `entity-picker.tsx` | Selector con búsqueda (Popover en escritorio, Drawer en móvil), navegable con teclado |
| `segmented-control.tsx` | Conmutador segmentado con indicador animado (`radiogroup`) |
| `list-controls.tsx` | `SortSelect` (orden) y `ViewToggle` (Tarjetas/Lista) para `DataToolbar` |
| `status-filter.tsx` | Filtro por estado en chips con conteo ("Todos" + estados), sin scroll lateral |
| `pagination-bar.tsx` | Paginación de servidor accesible ("Mostrando 1–20 de N") |
| `chip-input.tsx` | Lista de etiquetas editable con contador y sugerencias |
| `contact-avatar/` | `ContactAvatar`: foto guardada del contacto sobre sus iniciales y el canal (Bandeja y Leads); `avatarSrc`, `fullAvatarUrl` |
| `photo-cycle/` | `CardPhotoCycler`: fotos que pasan solas en las tarjetas (hover, foco, deslizar y autoplay en táctil) |
