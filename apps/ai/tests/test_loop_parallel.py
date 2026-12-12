"""(loop.py): las lecturas independientes de una ronda corren en paralelo, en el orden de las
llamadas; las escrituras siguen en serie; y tras `pausar_conversacion` no hay otra ronda."""

import asyncio
from typing import Any

from conftest import TENANT_ID, ScriptedLLM, call_resp, text_resp

from agent.engine.loop import GenerationSettings, Usage, run_tool_loop
from tools.state import RunState, ToolTraceEntry


class FakeRuntime:
    """Runtime mínimo: registra el orden de inicio/fin y deja la traza como el real."""

    def __init__(self, delays: dict[str, float]) -> None:
        self.state = RunState(tenant_id=TENANT_ID)
        self.delays = delays
        self.log: list[str] = []
        self.inflight = 0
        self.max_inflight = 0

    async def execute(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        self.inflight += 1
        self.max_inflight = max(self.max_inflight, self.inflight)
        self.log.append(f"inicio:{name}:{args.get('k')}")
        await asyncio.sleep(self.delays.get(f"{name}:{args.get('k')}", 0))
        self.inflight -= 1
        self.log.append(f"fin:{name}:{args.get('k')}")
        if name == "pausar_conversacion":
            self.state.agent_paused = {"reason": "bot_detected", "detail": "x"}
        self.state.trace.append(ToolTraceEntry(name, dict(args), True, 0))
        return {"success": True, "data": {"k": args.get("k")}}


def gen() -> GenerationSettings:
    return GenerationSettings(temperature=0.8)


async def _loop(llm, rt):
    return await run_tool_loop(
        llm=llm,
        model="m",
        system="s",
        contents=[],
        runtime=rt,
        max_rounds=4,
        usage=Usage(),
        gen=gen(),
    )


async def test_lecturas_de_una_ronda_en_paralelo_y_traza_en_orden():
    rt = FakeRuntime({"ver_propiedad:1": 0.05, "ver_propiedad:2": 0.0})
    llm = ScriptedLLM(
        call_resp(
            ("ver_propiedad", {"k": 1}),
            ("ver_propiedad", {"k": 2}),
            ("info_inmobiliaria", {"k": 3}),
        ),
        text_resp("listo"),
    )
    assert await _loop(llm, rt) == "listo"
    assert rt.max_inflight == 3  # las tres al tiempo
    assert [t.args["k"] for t in rt.state.trace] == [1, 2, 3]  # la traza en el orden pedido
    parts = llm.calls[1]["contents"][-1].parts
    assert [p.function_response.response["data"]["k"] for p in parts] == [1, 2, 3]


async def test_las_escrituras_van_en_serie_entre_lecturas():
    rt = FakeRuntime({"ver_propiedad:1": 0.02})
    llm = ScriptedLLM(
        call_resp(
            ("ver_propiedad", {"k": 1}),
            ("actualizar_lead", {"k": 2}),
            ("consultar_disponibilidad", {"k": 3}),
        ),
        text_resp("ok"),
    )
    await _loop(llm, rt)
    assert rt.max_inflight == 1
    assert rt.log == [
        "inicio:ver_propiedad:1",
        "fin:ver_propiedad:1",
        "inicio:actualizar_lead:2",
        "fin:actualizar_lead:2",
        "inicio:consultar_disponibilidad:3",
        "fin:consultar_disponibilidad:3",
    ]


async def test_tras_pausar_no_hay_otra_ronda_del_modelo():
    rt = FakeRuntime({})
    llm = ScriptedLLM(call_resp(("pausar_conversacion", {"k": 1})), text_resp("no debería llegar"))
    assert await _loop(llm, rt) == ""
    assert len(llm.calls) == 1
