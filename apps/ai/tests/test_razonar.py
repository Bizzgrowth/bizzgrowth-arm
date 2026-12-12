"""«¿es interior o exterior?» (chat real 2026-12-07, ESC-00006).

El 101 no traía ese dato en la ficha: la IA dijo «no viene en la ficha, te lo confirma la asesora» y
escaló a la primera pregunta. La lección: razonar con lo que ya se tiene antes de decir «no sé», y
escalar un dato solo si el cliente insiste tras una respuesta útil.

el 101 tiene vista interior y no da a la calle (lo confirman el dueño y los documentos).
La deducción de «Edificio X en la dirección = no es un conjunto» no salía de los datos: se
razona solo con lo que dicen los datos y nunca se afirma lo que no dicen.
"""

from test_vendedor import _prompt, _section


def test_principio_razonar_antes_de_decir_no_se():
    s = _section(_prompt(), "**ESPÍRITU COMERCIAL")
    for regla in (
        "Razona antes de decir «no sé»",
        "el 101 está en el primer piso",
        "nunca afirmes lo que los datos no dicen",
        "pregunta en una línea a cuál se refiere",
        "Nunca un «no sé» seco",
    ):
        assert regla in s, regla
    assert "Edificio X" not in s and "no es un conjunto" not in s.replace("si es conjunto", "")


def test_ejemplo_real_interior_exterior():
    s = _section(_prompt(), "**CONVERSACIONES MODELO")
    assert "«¿es interior o exterior?»" in s
    assert "lo que dice su descripción" in s and "«¿Te refieres a si da a la calle?»" in s
    assert "«eso lo ves en la visita»" in s  # como lo que NO se hace
    assert "no es un conjunto cerrado" not in s.lower()


def test_dato_faltante_no_se_escala_a_la_primera():
    s = _section(_prompt(), "**ESCALACIÓN A UN ASESOR")
    assert "NI se deduce de ella" in s
    assert "nunca a la primera pregunta" in s
