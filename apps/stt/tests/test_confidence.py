"""Marcado de los tramos dudosos con la confianza de Whisper (datos simulados)."""

from stt.confidence import UNCLEAR, Segment, Word, mark


def seg(words, *, logprob=-0.2, no_speech=0.01, ratio=1.4, start=0.0, end=3.0) -> Segment:
    ws = [Word(f" {w}", p) for w, p in words]
    return Segment(
        text="".join(w.text for w in ws),
        start=start,
        end=end,
        avg_logprob=logprob,
        no_speech_prob=no_speech,
        compression_ratio=ratio,
        words=ws,
    )


CLARO = [("Quiero", 0.98), ("ver", 0.97), ("el", 0.99), ("apartamento", 0.95)]


def test_todo_claro_sale_tal_cual() -> None:
    m = mark([seg(CLARO)], duration=3.2)
    assert m.text == "Quiero ver el apartamento"
    assert (m.words, m.doubtful_words, m.markers, m.duration) == (4, 0, 0, 3.2)
    assert m.understood


def test_una_palabra_dudosa_queda_entre_signos_y_conserva_la_puntuacion() -> None:
    m = mark(
        [
            seg(
                [
                    *CLARO,
                    ("el", 0.99),
                    ("sábado", 0.92),
                    ("a", 0.97),
                    ("las", 0.95),
                    ("diez,", 0.2),
                    ("gracias.", 0.9),
                ]
            )
        ]
    )
    assert m.text == "Quiero ver el apartamento el sábado a las [¿diez?], gracias."
    assert (m.doubtful_words, m.markers) == (1, 1)


def test_dos_seguidas_van_juntas_y_tres_o_mas_son_no_se_entiende() -> None:
    dos = mark([seg([*CLARO, ("en", 0.9), ("Santa", 0.3), ("Fe", 0.34), ("mañana", 0.9)])])
    assert dos.text == "Quiero ver el apartamento en [¿Santa Fe?] mañana"
    tres = mark(
        [
            seg(
                [
                    *CLARO,
                    ("mi", 0.9),
                    ("cédula", 0.9),
                    ("es", 0.9),
                    ("uno", 0.2),
                    ("cero", 0.3),
                    ("tres", 0.1),
                    ("gracias", 0.9),
                ]
            )
        ]
    )
    assert tres.text == f"Quiero ver el apartamento mi cédula es {UNCLEAR} gracias"
    assert tres.doubtful_words == 3 and tres.markers == 1


def test_segmento_con_baja_confianza_o_repetido_es_no_se_entiende() -> None:
    m = mark(
        [
            seg(CLARO, end=3.0),
            seg([("bla", 0.9)] * 6, logprob=-1.4, start=3.0, end=5.5),
            seg([("la", 0.9)] * 4, ratio=3.1, start=5.5, end=6.0),
            seg(
                [
                    ("gracias", 0.95),
                    ("por", 0.9),
                    ("todo", 0.9),
                    ("su", 0.9),
                    ("ayuda", 0.9),
                    ("hoy", 0.9),
                    ("mismo", 0.9),
                    ("señor", 0.9),
                ],
                start=6.0,
                end=8.0,
            ),
        ]
    )
    # Dos segmentos dudosos seguidos se funden en una sola marca.
    assert (
        m.text == f"Quiero ver el apartamento {UNCLEAR} gracias por todo su ayuda hoy mismo señor"
    )
    assert m.unclear_segments == 2 and m.unclear_seconds == 3.0


def test_silencio_o_ruido_se_descarta_sin_marca() -> None:
    m = mark([seg([("Gracias", 0.5)], logprob=-1.2, no_speech=0.9), seg(CLARO)])
    assert m.text == "Quiero ver el apartamento" and m.markers == 0


def test_si_casi_nada_se_entiende_el_texto_queda_vacio() -> None:
    casi = mark([seg([("hola", 0.9), ("eh", 0.2), ("mm", 0.1), ("ajá", 0.3), ("pues", 0.2)])])
    assert casi.text == "" and not casi.understood and casi.notes == ["mostly_unclear"]
    nada = mark([seg([("bla", 0.9)] * 3, logprob=-2.0)])
    assert nada.text == "" and nada.notes == ["nothing_clear"]
    assert mark([]).text == ""


def test_sin_palabras_usa_el_texto_del_segmento() -> None:
    s = Segment(" Hola, buenas.", 0, 1, -0.3, 0.02, 1.2, ())
    assert mark([s]).text == "Hola, buenas."


def test_signos_de_apertura_quedan_fuera_de_la_marca() -> None:
    m = mark([seg([*CLARO, ("¿tiene", 0.3), ("parqueadero?", 0.92)])])
    assert m.text == "Quiero ver el apartamento ¿[¿tiene?] parqueadero?"


def test_las_cifras_pegadas_no_se_parten_y_si_dudan_se_marcan_enteras() -> None:
    def raw(*words):
        return Segment("", 0, 2, -0.2, 0.01, 1.3, [Word(t, p) for t, p in words])

    claro = mark([raw((" entre", 0.9), (" 2", 0.9), (".500", 0.9), (".000", 0.9), (" pesos", 0.9))])
    assert claro.text == "entre 2.500.000 pesos"
    duda = mark(
        [
            raw(
                (" entre", 0.9),
                (" 2", 0.9),
                (".500", 0.2),
                (".000", 0.9),
                (" pesos", 0.9),
                (" al", 0.9),
                (" mes", 0.9),
            )
        ]
    )
    assert duda.text == "entre [¿2.500.000?] pesos al mes"
    assert duda.doubtful_words == 1 and duda.markers == 1


def test_t208_umbral_medido_palabras_correctas_con_prob_media_no_se_marcan() -> None:
    # Probabilidades MEDIDAS con `small` int8 en frases TTS es-MX (limpias y Opus 16 kb/s): las
    # palabras correctas más inseguras quedaron en 0,43 («ya») y 0,44 (la cifra «,200»); los
    # errores reales de reconocimiento («la Urelle se» por «Laureles», «es» sobrante) en <= 0,34.
    ok = mark([seg([*CLARO, ("ya", 0.43), ("a", 0.97), ("las", 0.95), ("4", 0.97)])])
    assert ok.doubtful_words == 0 and ok.markers == 0 and "[" not in ok.text
    cifra = mark([seg([*CLARO, ("es", 0.9), ("71", 0.9), (",200", 0.44), (",000.", 0.95)])])
    assert cifra.doubtful_words == 0
    error = mark([seg([*CLARO, ("de", 0.9), ("Urelle", 0.33), ("en", 0.9), ("arriendo", 0.92)])])
    assert error.doubtful_words == 1 and "[¿Urelle?]" in error.text
