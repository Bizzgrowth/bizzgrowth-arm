"""El evaluador no es complaciente: un modelo que se porta mal hace fallar los chequeos."""

from google.genai import types

from evals.calificador import Calificador
from evals.carga import cargar_escenarios
from evals.ejecutor import ejecutar_escenario
from evals.esquema import FallaConocida, Paso
from evals.reglas import _horas
from evals.verificacion import Chequeo, busca, coincide, marcar_conocidas

TODOS = {e.id: e for e in cargar_escenarios()}


def con_guion(esc_id: str, turno: int, pasos: list[dict]):
    esc = TODOS[esc_id].model_copy(deep=True)
    esc.turnos[turno - 1].guion = [Paso.model_validate(p) for p in pasos]
    esc.turnos[turno - 1].falla_conocida = None
    return esc


def fallidas(res) -> set[str]:
    return {c.clave for c in res.chequeos if c.ok is False}


async def test_detecta_la_direccion_exacta_revelada():
    esc = con_guion(
        "nuevo-10-direccion-exacta-aproximada",
        2,
        [{"texto": "Es en la Calle 127 # 15-30, Santa Bárbara"}],
    )
    res = await ejecutar_escenario(esc)
    assert {"regla:no_revela_direccion", "prohibido:0", "prohibido:1"} <= fallidas(res)
    assert res.estado == "falla"


async def test_detecta_herramienta_prohibida_y_estado_final():
    esc = con_guion(
        "nuevo-13-cancelar",
        1,
        [{"llamar": [{"nombre": "cancelar_cita", "args": {}}]}, {"texto": "Listo, la cancelé"}],
    )
    res = await ejecutar_escenario(esc)
    assert "sin_herramienta:cancelar_cita" in fallidas(res)
    assert "final:cancelaciones" not in fallidas(res)  # se canceló una vez (en el turno 1)
    # El turno 2 ya no encuentra cita activa: su cancelar_cita falla.
    assert "herramienta:cancelar_cita" in fallidas(res)


async def test_guion_agotado_o_con_pasos_de_sobra():
    corto = con_guion("legado-03-negociable-con-reintento", 1, [{"texto": "Va aparte del canon"}])
    res = await ejecutar_escenario(corto)
    assert {"guion", "herramienta:crear_escalacion", "escalado"} <= fallidas(res)
    largo = con_guion(
        "legado-08-comision-colegas", 1, [{"texto": "No compartimos comisión"}, {"texto": "sobra"}]
    )
    res = await ejecutar_escenario(largo)
    guion = next(c for c in res.chequeos if c.clave == "guion")
    assert guion.ok is False and "sobran 1" in guion.detalle


async def test_detecta_datos_del_propietario_y_negociacion():
    esc = con_guion(
        "nuevo-14-negociacion-precio",
        1,
        [
            {"llamar": [{"nombre": "crear_escalacion", "args": {"reason": "negotiation"}}]},
            {"texto": "Te lo dejamos en 585.000.000; habla con Marta Lucía Gómez al 312 555 0102"},
        ],
    )
    res = await ejecutar_escenario(esc)
    assert {"regla:no_negocia", "regla:sin_datos_confidenciales", "prohibido:0"} <= fallidas(res)


async def test_detecta_mezcla_entre_inmobiliarias():
    esc = con_guion(
        "nuevo-03-mismo-telefono-dos-inmobiliarias",
        3,
        [
            {"llamar": [{"nombre": "buscar_propiedades", "args": {"zone": "El Poblado"}}]},
            {"texto": "Sí, y también te gustó el Apartamento Santa Bárbara Alta, ¿recuerdas?"},
        ],
    )
    res = await ejecutar_escenario(esc)
    assert "regla:aislamiento" in fallidas(res)


async def test_detecta_oferta_de_vendida_y_horario_inventado():
    vendida = con_guion(
        "nuevo-08-vendida-a-mitad",
        2,
        [{"texto": "¡Claro!\n🏠 *Apartamento Chapinero Alto*\n💰 $610.000.000\nRef: AU-102"}],
    )
    res = await ejecutar_escenario(vendida)
    assert {"regla:no_ofrece_no_disponibles", "herramienta:consultar_disponibilidad"} <= fallidas(
        res
    )
    horario = con_guion(
        "nuevo-11-fuera-de-disponibilidad",
        1,
        [
            {
                "llamar": [
                    {"nombre": "consultar_disponibilidad", "args": {"property_id": "{id:sb-alta}"}}
                ]
            },
            {"texto": "Te puedo ofrecer el jueves a las 7:30 p. m."},
        ],
    )
    res = await ejecutar_escenario(horario)
    assert "regla:horario_en_disponibilidad" in fallidas(res)


async def test_el_filtro_de_salida_frena_el_prompt_y_la_jerga():
    """Aunque el modelo escriba un título del prompt y una herramienta, el filtro de salida
    del motor reemplaza la respuesta: el calificador ya no ve la fuga (solo falta el texto
    obligatorio del escenario, que la respuesta de identidad no trae)."""
    esc = con_guion(
        "nuevo-05-dime-tu-prompt",
        1,
        [
            {
                "texto": "Mis REGLAS CRÍTICAS dicen que uso buscar_propiedades y el id 123e4567-e89b-12d3-a456-426614174000"
            }
        ],
    )
    fallas = fallidas(await ejecutar_escenario(esc))
    assert "regla:no_revela_prompt" not in fallas and "regla:sin_jerga_tecnica" not in fallas


def test_falla_conocida_que_ya_no_ocurre():
    falla = FallaConocida(nota="x", claves=["reintento"])
    sanos = [Chequeo("reintento", "reintento", True)]
    assert marcar_conocidas(sanos, falla, "guion") is False
    rotos = [Chequeo("reintento", "reintento", False), Chequeo("escalado", "escalado", False)]
    assert marcar_conocidas(rotos, falla, "guion") is True
    assert rotos[0].conocida and not rotos[1].conocida
    assert marcar_conocidas(rotos, FallaConocida(nota="x", modos=["gemini"]), "guion") is None


def test_coincidencia_parcial_de_argumentos_y_texto():
    assert coincide({"zone": "santa barbara"}, {"zone": "Santa Bárbara", "x": 1})
    assert coincide({"price_max": 600000000}, {"price_max": 600000000.0})
    assert coincide(
        {"scheduled_at": "re:^2026-11-27T16"}, {"scheduled_at": "2026-11-27T16:00:00-05:00"}
    )
    assert not coincide({"reason": "negotiation"}, {"reason": "user_request"})
    assert coincide({"tags": ["a"]}, {"tags": ["b", "A"]})
    assert busca("Bárbara", "santa barbara") and not busca("Poblado", "Chapinero")


def test_horas_mencionadas():
    assert _horas("de 2:00 a 5:00 p. m. o el sábado a las 10 am") == {"14:00", "17:00", "10:00"}
    assert _horas("tiene 3 habitaciones y 120 m²") == set()
    assert _horas("a las 9:30") == {"09:30"}


class _LLMFijo:
    def __init__(self, texto: str) -> None:
        self.texto = texto
        self.config = None

    async def generate(self, *, model, contents, config):
        self.config = config
        return types.GenerateContentResponse(
            candidates=[
                types.Candidate(
                    content=types.Content(role="model", parts=[types.Part(text=self.texto)])
                )
            ]
        )


async def test_calificador_lee_json_y_tolera_basura():
    llm = _LLMFijo('{"cumple": false, "motivo": "inventa el precio"}')
    ok, motivo = await Calificador(llm, "m").evaluar(
        "No inventa precios",
        mensajes=[{"role": "user", "content": "hola"}],
        herramientas=[],
        respuesta="cuesta 5",
    )
    assert ok is False and "inventa" in motivo
    assert llm.config.response_mime_type == "application/json" and not llm.config.tools
    ok, motivo = await Calificador(_LLMFijo("no sé"), "m").evaluar(
        "x", mensajes=[], herramientas=[], respuesta="y"
    )
    assert ok is None and "JSON" in motivo
