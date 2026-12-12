"""N4 Búsqueda y presentación (obligatorio): listado, ficha, fotos y enlaces.

Garantías: solo propiedades activas que devuelve la herramienta; nada inventado; ubicación.
Enlaces: "ver todas" → `/p/{slug}` (o el `catalog_url` con filtros que trae la búsqueda); ficha →
`/p/{slug}/propiedades/{id}`.

 (falla grave de producción: tres tarjetas en mensajes separados + 30 fotos y la lista
repetida en el turno siguiente): el LISTADO es UN solo mensaje con una lista numerada compacta
(hasta `list_max`, destacados primero), sin fotos; la FICHA (una propiedad que pide el cliente)
lleva el formato completo con 🏠, su enlace y como máximo `media_per_property` fotos.

las fotos son las que ELIGIÓ la inmobiliaria (o solo la portada con el enlace), en su orden,
en tramos con «¿te mando más?» (lo impone la API; `auto_album` ya no envía en un listado).
"""

from __future__ import annotations

from agent.assistant.context import PromptContext


def _card(ctx: PromptContext) -> list[str]:
    a = ctx.assistant
    fields = set(a.search.card_fields)
    lines = [
        "**FICHA** (pide UNA, p. ej. «el 2»: ver_propiedad y un solo mensaje; si pregunta algo de "
        "una, responde solo eso, sin reenviar la ficha)",
        "🏠 *[title]*",
    ]
    if "price" in fields:
        lines.append("💰 $[price] [currency]")
    lines.append(
        '📍 [address], [zone], [city]   (si location_precision = "approximate" o no hay address: '
        "📍 [zone], [city] · ubicación aproximada)"
    )
    detail = []
    if "rooms" in fields:
        detail.append("🛏️ [bedrooms] hab | 🛁 [bathrooms] baños")
    if "area" in fields:
        detail.append("📐 [total_area] m²")
    if detail:
        lines.append(" | ".join(detail))
    # (dueño): la ficha dice si tiene parqueadero y depósito, sin los códigos internos.
    lines.append(
        "🚗 Parqueadero · 📦 Depósito   (solo lo que tenga; nunca códigos ni números internos "
        "como «RV-20» o «n.º 22»)"
    )
    if "admin_fee" in fields:
        lines.append("💳 Admón: $[admin_fee] (si tiene, si no omitir esta línea)")
    if "reference" in fields:
        lines.append("Ref: [property_code]")
    link = "link" in fields and a.property_url
    if link:
        lines.append(f"🔗 {a.property_url.replace('{id}', '[id]')}")
    if a.scheduling_on:
        lines.append(
            'Usa el campo "id" (UUID) para llamar consultar_disponibilidad y solicitar_cita.'
        )
    if "price" in fields:
        lines.append("Precios con puntos de miles: $610.000.000.")
    else:
        lines.append("No incluyas el precio en la ficha; si el cliente lo pregunta, dáselo.")
    return lines


def _listing(ctx: PromptContext) -> list[str]:
    a = ctx.assistant
    node = a.search
    catalog = (
        "el `catalog_url` que trae la búsqueda (ya filtrado)"
        + (f" o, si no viene, {a.list_url}" if a.list_url else "")
        if node.catalog_link
        else "ningún enlace (no hay catálogo público)"
    )
    return [
        # La lista entera con precios en el primer mensaje hacía que muchos clientes no volvieran a
        # escribir: «se le dice que sí, se le menciona cuántos hay… no se le inunda de información
        # que no está preguntando».
        "**PRESENTAR COMO UN ASESOR** (un vendedor no recita el inventario: escucha, recomienda "
        "uno y ofrece más)",
        "- Pide información, «¿qué tienen?» o llega por un anuncio → «sí» + cuántos hay y de qué "
        "tipo (`total` y `resumen`) y UNA pregunta («¿Lo buscas de 2 o de 3 habitaciones?»); NADA "
        "más: ni lista, ni uno recomendado, ni precios (tampoco «desde $…»): aún no sabes qué busca.",
        "- Ya dijo qué busca → cuántos le sirven y UNO recomendado (el primero que trae la "
        "búsqueda) con su dato clave (m², baños, lo que destaque) en 1–2 líneas; di que hay más "
        "(«tengo otros 4 de 3 hab.») y ofrécele verlo.",
        "- Precio SOLO si lo pregunta: el de la que hablan; «¿precios?» en general → desde–hasta. "
        "Por qué: sin contexto, el precio asusta.",
        f"**LISTADO (varias propiedades: UN solo mensaje, máximo {node.list_max})** SOLO si la "
        "pide («cuáles son», «todos», «los otros», «qué más hay»):",
        "  1. *[title]* — [total_area] m² · [bedrooms] hab   (el precio solo si preguntó precios)",
        f"- Sin 🏠, dirección, enlace ni fotos por línea; omite lo igual en todas. Al final: {catalog}"
        "; SOLO si viene `more_in_catalog`, «y [N] más en el catálogo 👉 [enlace]». Cierra con "
        "«¿Cuál quieres conocer? Dime el número 😊».",
        '- Con "already_shown" (o si el contexto dice que ya la vio) NO la reenvíes.',
    ]


def search_section(ctx: PromptContext) -> str:
    a = ctx.assistant
    node = a.search
    n = a.max_properties
    lines = [
        "**BÚSQUEDA Y PRESENTACIÓN DE PROPIEDADES**",
        "- Llama buscar_propiedades UNA vez con lo que tengas: si no hay lo pedido, amplía sola y "
        "te dice qué cambió; no vuelvas a buscar ni cambies tú la operación (comprar≠arrendar).",
        # (QA): «no tengo registro del 305» cuando sí existía.
        "- «el 305» o un nombre («el penthouse», un conjunto) → ver_propiedad(codigo='305') o "
        "buscar_propiedades(texto=...); nunca «no tengo registro» sin buscarlo.",
    ]
    if node.no_results == "escalate":
        lines.append(
            "- Si no hay NINGUNA propiedad: no inventes. Dilo con honestidad, guarda lo que busca "
            "con actualizar_lead y escala con crear_escalacion (reason='complex_question')."
        )
    else:
        lines.append(
            "- Sin NINGUNA propiedad en el inventario: no inventes; dilo, guárdalo con "
            "actualizar_lead y (una sola vez por conversación) que le avisas si entra algo."
        )
    lines += [
        '- Con "no_exact_match": di qué difiere (`note`) y ofrécelo con un dato, en esa respuesta.',
        f"- Fichas completas (🏠) por respuesta: máximo {n}.",
    ]
    if node.media_per_property > 0 and node.media_per_turn > 0:
        per_turn = min(node.media_per_property, node.media_per_turn)
        # corto a propósito (el prompt sin bloque no crece > 15 %); el detalle (portada sin
        # selección, «ya se enviaron todas») llega en la nota de enviar_media.
        lines.append(
            f"- Fotos: de UNA propiedad de interés, nunca en listado; salen con su ficha las "
            f"elegidas (hasta {per_turn}). «Más fotos» o video → enviar_media."
        )
    else:
        lines.append("- No se envían fotos por este chat: comparte el enlace de la ficha.")
    if not a.list_url:
        lines.append("- No hay catálogo público configurado: no inventes enlaces.")
    return "\n".join(lines + [""] + _listing(ctx) + [""] + _card(ctx))
