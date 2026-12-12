"""Presentar como un asesor, no recitar el inventario (chats reales 29-nov a 7-dic).

«Quiero información del proyecto» → la IA mandaba la lista de los 7 apartamentos con precios; 12 de
20 clientes de la pauta no volvieron a escribir. El dueño: «se le dice que sí, se le menciona
cuántos hay… no se le inunda de toda la información que no está preguntando». La ficha dice si
tiene parqueadero y depósito, sin los códigos internos («RV-20», «n.º 22»), y sin la «Ref.».
"""

from test_vendedor import _prompt, _section

from app.assistant_vocabulary import DEFAULT_CARD_FIELDS


def test_primero_cuantos_hay_y_una_pregunta_sin_lista_ni_precios():
    s = _section(_prompt(), "**PRESENTAR COMO UN ASESOR")
    assert "cuántos hay y de qué tipo" in s and "ni uno recomendado, ni precios" in s
    assert "UNO recomendado" in s and "di que hay más" in s
    assert "«¿precios?» en general → desde–hasta" in s


def test_la_lista_solo_si_la_pide_y_sin_precio_por_defecto():
    s = _section(_prompt(), "**LISTADO")
    assert "SOLO si la pide" in s
    assert "(el precio solo si preguntó precios)" in s
    assert "$[precio]" not in s


def test_busca_primero_pero_no_responde_con_la_lista():
    s = _section(_prompt(), "**CALIFICACIÓN")
    assert "responde como dice PRESENTAR COMO UN ASESOR (no con la lista)" in s
    assert "Muestra primero" not in s


def test_ejemplo_modelo_informacion_del_proyecto():
    s = _section(_prompt(), "**CONVERSACIONES MODELO")
    assert "«quiero información del proyecto»" in s and "con precios: no la pidió" in s


def test_ficha_con_parqueadero_y_deposito_sin_codigos_ni_ref():
    s = _section(_prompt(), "**FICHA")
    assert "🚗 Parqueadero · 📦 Depósito" in s and "«RV-20»" in s
    assert "reference" not in DEFAULT_CARD_FIELDS
    assert "Ref: [property_code]" not in s
