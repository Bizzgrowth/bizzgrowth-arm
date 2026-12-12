"""Convierte texto a trazos SVG con kerning real (HarfBuzz) desde una fuente variable instanciada.

Uso: python outline.py <specs.json> <salida.json>
specs: {"clave": {"font": ruta, "wght": 600, "opsz": 72|null, "text": "ARM", "cap": 100,
                  "tracking": -0.005, "adjust": {"2": -0.01}}}
"""

import io
import json
import sys
from functools import cache

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer


@cache
def instance(path: str, wght: float, opsz: float | None) -> bytes:
    f = TTFont(path)
    axes = {'wght': wght}
    if opsz is not None:
        axes['opsz'] = opsz
    static = instancer.instantiateVariableFont(f, axes)
    static.flavor = None  # HarfBuzz lee TTF/OTF, no WOFF2
    out = io.BytesIO()
    static.save(out)
    return out.getvalue()


def fmt(v: float) -> str:
    s = f'{v:.2f}'.rstrip('0').rstrip('.')
    return '0' if s == '-0' else s


def num(v: float) -> str:
    s = f'{v:.1f}'.rstrip('0').rstrip('.')
    if s in ('-0', ''):
        s = '0'
    if s.startswith('0.'):
        s = s[1:]
    elif s.startswith('-0.'):
        s = '-' + s[2:]
    return s


def join(vals: list[float]) -> str:
    out = ''
    for v in vals:
        t = num(v)
        if out and not t.startswith('-') and not (t.startswith('.') and '.' in out.split(' ')[-1].split('-')[-1] and False):
            out += ' '
        out += t
    return out


def compact(ops: list) -> str:
    """Ruta relativa con 1 decimal (en unidades donde la altura de mayúsculas = 100)."""
    r = lambda v: round(v * 10) / 10
    cx = cy = 0.0
    sx = sy = 0.0
    parts: list[str] = []
    for op, pts in ops:
        if op == 'moveTo':
            x, y = (r(pts[0][0]), r(pts[0][1]))
            parts.append('M' + join([x, y]) if not parts else 'm' + join([x - cx, y - cy]))
            cx, cy = sx, sy = x, y
        elif op == 'lineTo':
            x, y = r(pts[0][0]), r(pts[0][1])
            if y == cy:
                parts.append('h' + num(x - cx))
            elif x == cx:
                parts.append('v' + num(y - cy))
            else:
                parts.append('l' + join([x - cx, y - cy]))
            cx, cy = x, y
        elif op == 'qCurveTo':
            # TrueType: varios puntos de control implícitos; se expanden a cuadráticas simples.
            from fontTools.pens.basePen import decomposeQuadraticSegment
            for (c, e) in decomposeQuadraticSegment(pts):
                c = (r(c[0]), r(c[1]))
                e = (r(e[0]), r(e[1]))
                parts.append('q' + join([c[0] - cx, c[1] - cy, e[0] - cx, e[1] - cy]))
                cx, cy = e
        elif op == 'curveTo':
            c1, c2, e = [(r(a), r(b)) for a, b in pts]
            parts.append('c' + join([c1[0] - cx, c1[1] - cy, c2[0] - cx, c2[1] - cy, e[0] - cx, e[1] - cy]))
            cx, cy = e
        elif op in ('closePath', 'endPath'):
            parts.append('z')
            cx, cy = sx, sy
    return ''.join(parts)


def outline(spec: dict) -> dict:
    data = instance(spec['font'], float(spec['wght']), spec.get('opsz'))
    static = TTFont(io.BytesIO(data))
    upem = static['head'].unitsPerEm
    os2 = static['OS/2']
    cap_target = float(spec['cap'])
    scale = cap_target / os2.sCapHeight

    face = hb.Face(data)
    buf = hb.Buffer()
    buf.add_str(spec['text'])
    buf.guess_segment_properties()
    hb.shape(hb.Font(face), buf, {'kern': True, 'liga': False})

    glyph_set = static.getGlyphSet()
    order = static.getGlyphOrder()
    pen = DecomposingRecordingPen(glyph_set)
    bounds = BoundsPen(glyph_set)
    x = 0.0
    track = float(spec.get('tracking', 0)) * upem
    adjust = spec.get('adjust', {})
    infos = list(zip(buf.glyph_infos, buf.glyph_positions))
    for i, (info, pos) in enumerate(infos):
        x += float(adjust.get(str(i), 0)) * upem
        name = order[info.codepoint]
        # y hacia abajo: línea base en y = cap (la parte alta de las mayúsculas queda en 0).
        m = (scale, 0, 0, -scale, (x + pos.x_offset) * scale, cap_target)
        glyph_set[name].draw(TransformPen(pen, m))
        glyph_set[name].draw(TransformPen(bounds, m))
        x += pos.x_advance + (track if i < len(infos) - 1 else 0)
    x0, y0, x1, y1 = bounds.bounds
    return {
        'd': compact(pen.value),
        'bbox': [round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)],
        'cap': cap_target,
        'xHeight': round(os2.sxHeight * scale, 2),
    }


if __name__ == '__main__':
    specs = json.load(open(sys.argv[1], encoding='utf-8'))
    result = {k: outline(v) for k, v in specs.items()}
    json.dump(result, open(sys.argv[2], 'w', encoding='utf-8'), indent=1)
    for k, v in result.items():
        print(k, v['bbox'], len(v['d']))
