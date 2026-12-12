# Reglas del Empleado IA por WhatsApp (fuente única)

> Reglas numeradas del copiloto del equipo y de los mensajes con opciones; el diseño técnico está en [COPILOTO](COPILOTO.md). Si una
> regla nueva contradice otra, se resuelve en «Conflictos resueltos» antes de programar. Vigentes salvo marca: 🔄 parcial · 📋 pendiente.

## A. Aislamiento y seguridad (no negociables)
- **A1** Lo de una inmobiliaria es solo de ella: el copiloto solo ve y toca datos de la dueña de la línea; otra = «no lo encontré» (RLS).
- **A2** Solo obedece a **personas autorizadas** registradas en el panel; cualquier otra (cliente, desconocido, excluido, apagado) se ignora en silencio, sin IA, sin guardar texto, sin crear leads.
- **A3** La identidad se prueba con un **código de vinculación** de un solo uso (el LID no se adivina de los leads).
- **A4** **Toda escritura** pide confirmación: resumen completo + SÍ de la **misma persona**, en el **mismo chat**, antes de 10 min; NO cancela; las consultas no piden confirmación.
- **A5** Los permisos son los **mismos del panel** (rol real del usuario vinculado); «solo consultar» no cambia nada; datos de propietarios solo con nivel de cambios (Ley 1581).
- **A6** Interruptores con **efecto inmediato** (general, por grupo/número y por persona): apagar cancela propuestas y códigos; un SÍ posterior o simultáneo no ejecuta.
- **A7** **Historial inmutable** de las conversaciones del equipo con el copiloto: no se borra ni modifica; solo se purgan a los 30 días los intentos de desconocidos.
- **A8** Errores explícitos: código en el monitor y mensaje claro a la persona; los mensajes sin texto (votos, reacciones sueltas, vacíos) no llegan a la IA.
- **A9** Costo controlado: límites por minuto y tope diario por persona e inmobiliaria.

## B. Chat individual vs. grupo
- **B1** **Individual:** todo mensaje es para el copiloto; SÍ/NO suelto vale si lo último del copiloto fue el resumen (o citándolo, o 👍/👎).
- **B2** **Grupo:** solo responde si lo **mencionan con @** o le **responden un mensaje suyo**; lo demás lo ignora.
- **B3** **Grupo = un hilo por persona:** la IA solo ve lo de esa persona y lo que el copiloto le respondió (≤ 8 mensajes, 30 min); el mensaje citado va completo como contexto.
- **B4** **Grupo:** confirma solo quien pidió, citando el resumen o con 👍/👎 sobre él; lo que escribe otra persona sobre esa propuesta se toma como pedido suyo.
- **B5** **Grupo:** cada respuesta sale citando el mensaje de la persona. **B6** Historial acotado en ambos casos.
- **B7** **Emojis de confirmación configurables por inmobiliaria** (Configuración › Notificaciones › Copiloto del equipo): cuáles confirman (por defecto 👍 ✅ ✔️ 👌) y cuáles cancelan (👎 ❌ 🚫), con cualquier tono de piel, **como reacción** sobre el resumen y/o **como mensaje** de solo el emoji (con las reglas del SÍ escrito). Pasan por los filtros del copiloto y **un emoji nunca llega a la IA**.
- **B8** **Equipo vs. lead:** un miembro **ACTIVO** (`authorized`, encendido y, si tiene usuario, con ese usuario activo) es equipo: su chat directo va al copiloto, nunca crea ni actualiza un lead y no cuenta como cliente. Desactivado, excluido o quitado sigue el camino de clientes; si lo reactivan vuelve al copiloto. Con el interruptor general apagado los activos siguen siendo equipo (se ignora su mensaje). En grupos nada cambia. `team_contact_keys()` solo incluye al equipo activo.

## C. Lo que se puede hacer desde WhatsApp (paridad con la plataforma)
- **C1** 🔄 Lo que se hace en la página se puede pedir por WhatsApp (individual o grupo), con las reglas A y B.
- **C2** Apartamentos: consultar, crear, editar cualquier dato del formulario, fotos (agregar, quitar, ordenar, portada) y enlace público.
- **C3** Propietarios: asignar, crear, ver y editar ficha.
- **C4** Citas: consultar, agendar, mover, cancelar, confirmar, marcar **realizada** y **no asistió** (últimos 14 días).
- **C5** Leads: consultar, estado, asesor, notas y **registrar un cliente nuevo** (con la declaración de autorización de datos y usuario vinculado).
- **C6** Chats y escalaciones: mensajes a clientes, «contéstale», apagar o encender la IA, tomar/soltar, asignar/resolver; también por el NOMBRE del cliente.
- **C7** Consultar el **historial** de cambios (solo lectura). **C8** 📋 Lo que queda solo en el panel está en [COPILOTO](COPILOTO.md) §4.1.
- **C9** **Configuración** por WhatsApp con los **permisos del rol real**, resumen antes → después y SÍ: encender/apagar el Empleado IA, horario, fechas especiales, emojis de confirmación, avisos y textos de avisos internos y, del Empleado IA (se PUBLICA al confirmar), fuera de horario, agenda, ventana de escucha, tono, escalación, spam, bienvenida y menús. Claves, API keys, conexiones, facturación, usuarios y borrar datos van al panel con enlace. Ver X1.
- **C10** **Nunca un cambio sobre el apartamento equivocado**: si la persona no lo nombró en su mensaje o hilo reciente y hay más de uno posible, el SERVIDOR pregunta «¿A cuál?» con opciones numeradas.
- **C11** **El periodo pedido se respeta en TODAS las consultas** («hoy», «esta semana»): lo calcula el servidor (zona de la inmobiliaria); si la consulta llegó sin periodo y el pedido nombra uno, se aplica el del texto.
- **C12** **«Mensajes», «clientes» y «leads» son SOLO de clientes** que le escriben a la línea: nunca el copiloto, los grupos ni el EQUIPO, ni en el copiloto ni en el Dashboard.
- **C13** **«Fotos para WhatsApp»**: consultar cuáles, elegir por número, sumar, quitar y ordenar, con propuesta + SÍ.

## D. Mensajes, formatos y menús (editables por inmobiliaria)
- **D1** Menús «que se pulsan»: API oficial de Meta = botones (≤ 3) o lista (≤ 10); QR = menú numerado. **Encuestas no.**
- **D2** La elección vuelve igual por ambas vías y se ve en la Bandeja.
- **D3** 🔄 **Mensajes y formatos editables por inmobiliaria** desde el panel, con valores por defecto, «restaurar», validación de límites de Meta y vista previa. Hoy: menús de la IA de clientes; las **plantillas del copiloto** (resumen, confirmación, guardado, errores, ayuda, bienvenida; individual y grupo) están reservadas (`copilot_templates`).
- **D4** 📋 Una plantilla editada **no puede quitar** el resumen completo ni la instrucción de confirmar (marcadores obligatorios al guardar). Por WhatsApp ya se rechazan variables desconocidas, órdenes para saltarse las reglas y enlaces ajenos.
- **D5** **Formato legible**: párrafos cortos, listas de un elemento por línea, *negrita* de un asterisco solo para el dato clave, sin Markdown; el prompt lo pide y `wa-format.ts` lo garantiza (nunca toca URLs ni lo que va a un cliente).

## E. Visibilidad en la plataforma
- **E1** La conversación con el copiloto se ve en la plataforma (solo administradores, solo lectura, con propuestas y su estado), sin convertirse en lead.
- **E2** Un chat por persona en la Bandeja. **E3** Auditoría «desde WhatsApp por <persona>» de cada cambio.
- **E4** **Grupos en la Bandeja** (filtro «Grupos»): nombre, autor de cada mensaje, fotos, audios con transcripción, responder como la línea; la IA no los lee salvo el copiloto (X5). Ver [CANALES-Y-BANDEJA](CANALES-Y-BANDEJA.md) §22.
- **E5** El hilo del copiloto muestra **todo como un chat de clientes**: fotos, notas de voz, persona, propuestas y la **traza de la IA** de cada turno.

## Conflictos resueltos
- **X0** «Responde a cualquiera del grupo» vs. «solo autorizadas»: vale lo último (A2).
- **X1** «Todo lo de la página por WhatsApp» vs. seguridad (celular robado o clonado): todo por WhatsApp. La protección es la vinculación por código (la autoriza la inmobiliaria), los permisos del rol real (C9) y el SÍ antes de cada cambio; no hay pagos ni tarjetas y lo demás es recuperable por el historial y los respaldos.
- **X2** Plantillas editables vs. confirmación segura: D4, marcadores obligatorios.
- **X3** El historial inmutable (A7) es el del equipo con el copiloto, no el de clientes.
- **X4** Encuestas (funcionan por QR) vs. no usarlas: no se usan (D1).
- **X5** A2 (lo del grupo que no es para el copiloto se descarta sin guardar el texto) vs. ver los grupos en la Bandeja: los grupos donde está la línea se ven en la Bandeja (filtro «Grupos», interruptor por inmobiliaria, permisos de Bandeja) y sus mensajes SÍ se guardan para mostrarlos. La IA nunca los lee ni contesta salvo el copiloto cuando lo mencionan o le responden.
