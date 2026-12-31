"""Equation morphs, dimming and a highlight, taken from the skill 3brown1blue by Rishi Khare.

Source: https://github.com/rishiskhare/3brown1blue , file skills/3brown1blue/templates/tbb.py, read on 30 December 2026.
The functions are copied unchanged, except that HIGHLIGHT and DIM_OPACITY are set here. The licence asks for this notice:

MIT License

Copyright (c) 2026 Rishi Khare

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
from __future__ import annotations

import re
from collections.abc import Iterable

from manim import *

HIGHLIGHT = "#f2f2f2"        # the light around the thing to look at (original: yellow)
DIM_OPACITY = 0.25          # as in the original

__all__ = ["tex", "parts", "TransformTex", "FromCopy", "dim", "undim", "focus_on", "FlashAround"]


# ---- formulas made of parts
_CONTROL_WORD_TAIL = re.compile(r"\\[A-Za-z]*$")
_SCRIPT_TAIL = re.compile(r"[\^_]\s*$")
_MACRO_ARG_TAIL = re.compile(r"(\\[A-Za-z]+|[}\]])\s*$")
_TEXT_COMMAND = re.compile(r"\\(?:text[a-z]*|mathrm|operatorname|mbox)\s*\{")


def _split_on_keys(s: str, keys: Iterable[str]) -> list[str]:
    """Split a TeX string into pieces so every occurrence of each key is its own piece.

    Matches that would land inside a control word (the "n" in \\infty, "\\pi" in \\pitchfork)
    are skipped — wrap variables in braces ("{n}") to be unambiguous, 3b1b's own trick.
    """
    keys = sorted({k for k in keys if k}, key=len, reverse=True)
    if not keys:
        return [s]
    pattern = re.compile("|".join(re.escape(k) for k in keys))
    text_spans = _text_spans(s)
    pieces, last, pos = [], 0, 0
    while True:
        m = pattern.search(s, pos)
        if m is None:
            break
        a, b = m.span()
        key = m.group()
        inside_word = key[0].isalpha() and _CONTROL_WORD_TAIL.search(s[:a])
        runs_on = key[-1].isalpha() and b < len(s) and s[b].isalpha() and (key[0] == "\\" or inside_word)
        in_text = any(lo <= a < hi for lo, hi in text_spans)  # the "x" of \text{max} is a word
        if inside_word or runs_on or in_text:
            pos = a + 1
            continue
        if a > last:
            pieces.append(s[last:a])
        pieces.append(key)
        last = pos = b
    if last < len(s):
        pieces.append(s[last:])
    return pieces


def _is_argument(prev: str, key: str) -> bool:
    if _SCRIPT_TAIL.search(prev):
        return True
    # After a macro, "}" or "]", a key that is a group, a letter or a macro ("{x}", "y" in
    # "\hat y", "\pi") may be its argument; bracing it is harmless if not. Operator keys like "="
    # are left alone so they keep their spacing ("{=}" would lose it).
    return (key[0] in "{\\" or key[0].isalnum()) and _MACRO_ARG_TAIL.search(prev) is not None


def _group_arguments(pieces: list[str], keys: set[str]) -> list[str]:
    """MathTex wraps each piece in its own \\special group, so a piece that is the argument of
    ^, _ or a macro ("e^{x}", "\\frac{x}{2}", "\\hat y") would hand that macro the \\special
    instead and LaTeX fails. Brace such pieces once more: "e^{" + "{x}" + "}" compiles.
    `pieces` must come from ONE input string, so the closing brace never joins another string."""
    out: list[str] = []
    for p in pieces:
        if p in keys and out and _is_argument(out[-1], p):
            out[-1] += "{"
            out.append(p)
            out.append("}")
        elif out and out[-1] == "}" and p not in keys:
            out[-1] += p  # fold the closing brace into the following plain piece of this string
        else:
            out.append(p)
    return out


def _text_spans(s: str) -> list[tuple[int, int]]:
    """(start, end) of the contents of every \\text{...}-style group: words, not math."""
    spans = []
    for m in _TEXT_COMMAND.finditer(s):
        depth, i = 1, m.end()
        while i < len(s) and depth:
            depth += {"{": 1, "}": -1}.get(s[i], 0) if s[i - 1] != "\\" else 0
            i += 1
        spans.append((m.end(), i - 1))
    return spans


def _colorize(mob: MathTex, t2c: dict) -> None:
    for part in mob.submobjects:
        color = t2c.get(getattr(part, "tex_string", None))
        if color is not None:
            part.set_color(color)


def tex(*strings: str, t2c: dict | None = None, isolate: Iterable[str] = (), font_size: float = 48,
        **kwargs) -> MathTex:
    """Math, the 3b1b way: `tex(r"f({x}) = {x}^2", t2c={"{x}": X_COLOR})`.

    Every t2c key and every `isolate` string becomes its own submobject (so TransformTex can
    match it and `parts(eq, key)` can select it). Splitting is done here rather than via
    MathTex(substrings_to_isolate=...), which drops glyphs with some dvisvgm builds.
    Wrap single-letter variables in braces ("{t}") so "t" inside \\int or \\theta is untouched.
    """
    t2c = dict(t2c or {})
    keys = list(t2c) + list(isolate)
    pieces: list[str] = []
    for s in strings:  # group per string, so each input string stays its own piece(s)
        pieces.extend(_group_arguments(_split_on_keys(s, keys), set(keys)))
    mob = MathTex(*pieces, font_size=font_size, **kwargs)
    # A brace added to close a group at the end of a string is its own glyph-less piece: drop it
    # so eq[i] and parts() only ever see real content.
    mob.remove(*[p for p in mob.submobjects
                 if getattr(p, "tex_string", None) == "}" and not p.family_members_with_points()])
    _colorize(mob, t2c)
    return mob


def parts(mob: MathTex, key: str) -> VGroup:
    """All submobjects whose tex string == key — CE's stand-in for ManimGL's `tex["key"]`.
    Index the result for one occurrence: parts(eq, "{x}")[1]."""
    return VGroup(*[p for p in mob.submobjects if getattr(p, "tex_string", None) == key])


# ---- morphs

def _parts_by_tex(mob: VMobject) -> dict[str, VGroup]:
    groups: dict[str, VGroup] = {}
    for p in mob.submobjects:
        groups.setdefault(getattr(p, "tex_string", None) or str(id(p)), VGroup()).add(p)
    return groups


class TransformTex(AnimationGroup):
    """Rearrange an equation (ManimGL TransformMatchingTex/Strings, rebuilt for CE).

    Pieces with equal tex strings glide to their new spots; `key_map={"=": r"\\approx"}` morphs
    pieces whose strings differ; everything else fades out/in. Build both sides with tex(...)
    or multi-arg MathTex so the pieces you care about are separate submobjects.

    Use this instead of CE's TransformMatchingTex(key_map=...), which in 0.22 raises
    "zip() argument 2 is longer than argument 1" whenever mapped pieces differ in glyph count.
    """

    def __init__(self, source: VMobject, target: VMobject, key_map: dict | None = None,
                 run_time: float = 2, path_arc: float = 0, fade_shift=ORIGIN, **kwargs):
        src, tgt = _parts_by_tex(source), _parts_by_tex(target)
        pairs = [(k, k) for k in src if k in tgt]
        for a, b in (key_map or {}).items():
            if a in src and b in tgt and a not in {p[0] for p in pairs} and b not in {p[1] for p in pairs}:
                pairs.append((a, b))
        used_s, used_t = {a for a, _ in pairs}, {b for _, b in pairs}
        anims = [Transform(src[a], tgt[b], path_arc=path_arc) for a, b in pairs]
        anims += [FadeOut(g, shift=fade_shift) for k, g in src.items() if k not in used_s]
        anims += [FadeIn(g, shift=fade_shift) for k, g in tgt.items() if k not in used_t]
        self._source, self._target = source, target
        # Scene.play adds these temporary groups to the scene; remember them to remove later.
        self._temp_groups = [*src.values(), *tgt.values()]
        super().__init__(*anims, run_time=run_time, **kwargs)

    def clean_up_from_scene(self, scene: Scene) -> None:
        super().clean_up_from_scene(scene)
        scene.remove(self._source, *self._temp_groups)
        scene.add(self._target)


def FromCopy(source: Mobject, target: Mobject, path_arc: float = -PI / 4, run_time: float = 1.5,
             **kwargs) -> Animation:
    """3b1b's most-used move: a copy flies from where a term *comes from* to where it lands,
    on a gentle arc, leaving the original in place."""
    return TransformFromCopy(source, target, path_arc=path_arc, run_time=run_time, **kwargs)


# ---- dimming and highlight

def _opacity(m: Mobject) -> tuple[float, ...] | None:
    """A part's own opacities: (fill, stroke, backstroke) for a VMobject, (alpha,) for an image."""
    if isinstance(m, VMobject):
        return m.get_fill_opacity(), m.get_stroke_opacity(), m.get_stroke_opacity(background=True)
    if isinstance(m, ImageMobject):
        return (float(getattr(m, "stroke_opacity", 1.0)),)
    return None


def _set_opacity(m: Mobject, values: tuple[float, ...]) -> None:
    if isinstance(m, VMobject):
        m.set_fill(opacity=values[0], family=False)
        m.set_stroke(opacity=values[1], family=False)
        m.set_stroke(opacity=values[2], background=True, family=False)
    elif isinstance(m, ImageMobject):
        m.set_opacity(values[0])


def _full_opacity(m: Mobject) -> tuple[float, ...] | None:
    """Opacity to dim from and restore to: remembered by the first dim(), else the current one."""
    return getattr(m, "_tbb_full_opacity", None) or _opacity(m)


def _hold_opacity(mob: Mobject, factor: float | None) -> None:
    """Objects redrawn by their own updaters (always_redraw, live_number) would reset to full
    opacity every frame; a trailing updater re-applies the dim. factor=None removes it."""
    old = mob.__dict__.pop("_tbb_hold", None)
    if old is not None:
        mob.remove_updater(old)
        mob.__dict__.pop("_tbb_hold_full", None)
    if factor is None or not any(p.updaters for p in mob.get_family()):
        return
    fulls = [f for f in (_full_opacity(p) for p in mob.get_family()) if f is not None and len(f) == 3]
    fill, stroke, back = (max(col) for col in zip(*fulls)) if fulls else (1.0, 1.0, 1.0)
    mob._tbb_hold_full = (fill, stroke, back)  # parts rebuilt while dimmed restore to these

    def hold(m):
        for p in m.get_family():
            if isinstance(p, VMobject):
                current = _opacity(p)
                _set_opacity(p, tuple(c and t * factor for c, t in zip(current, (fill, stroke, back))))

    mob.add_updater(hold)
    mob._tbb_hold = hold


class _FadeParts(Animation):
    """Animate every part of `mob` to `factor` x its full opacity. Full opacities are remembered
    when the first dim *plays* (not when it is built) and forgotten when restore=True finishes."""

    def __init__(self, mob: Mobject, factor: float, restore: bool = False, **kwargs):
        self.factor, self.restore = factor, restore
        super().__init__(mob, **kwargs)

    def begin(self) -> None:
        self._parts = []
        held = getattr(self.mobject, "_tbb_hold_full", None)  # set while a redrawn object is dimmed
        for p in self.mobject.get_family():
            full = _full_opacity(p)
            if full is None:
                continue
            if held is not None and len(full) == 3 and "_tbb_full_opacity" not in p.__dict__:
                full = tuple(h if c else 0.0 for c, h in zip(full, held))  # rebuilt while dimmed
            p.__dict__.setdefault("_tbb_full_opacity", full)
            self._parts.append((p, _opacity(p), tuple(x * self.factor for x in full)))
        super().begin()

    def interpolate_mobject(self, alpha: float) -> None:
        a = self.rate_func(alpha)
        for p, start, end in self._parts:
            _set_opacity(p, tuple(x + (y - x) * a for x, y in zip(start, end)))

    def finish(self) -> None:
        # Animation.finish() resumes the mobject's updaters and runs them once, so a hold must be
        # removed before it when restoring (else it re-dims), and added after it when dimming.
        if self.restore:
            _hold_opacity(self.mobject, None)
        super().finish()
        if self.restore:
            for p, _, _ in self._parts:
                p.__dict__.pop("_tbb_full_opacity", None)
        else:
            _hold_opacity(self.mobject, self.factor)


def _split_kept(m: Mobject, keep_ids: set[int]) -> list[tuple[Mobject, bool]]:
    """`m` as its largest pieces, in drawing order, each marked kept or not: a group holding
    one kept glyph becomes [(rest..., False), (glyph, True), ...]."""
    if id(m) in keep_ids:
        return [(m, True)]
    if not any(id(sm) in keep_ids for sm in m.get_family()):
        return [(m, False)]
    return [piece for sub in m.submobjects for piece in _split_kept(sub, keep_ids)]


def _ids_of(keep) -> set[int]:
    """Family ids of mobjects given directly or as lists/groups (parts(eq, key), [a, b])."""
    kept = [m for k in keep for m in ([k] if isinstance(k, Mobject) else k)]
    return {id(m) for k in kept for m in k.get_family()}


def dim(*mobs: Mobject, opacity: float | None = None) -> list[Animation]:
    """Push mobjects into the background: self.play(*dim(a, b)). Each part keeps its own
    proportions (an outline stays an outline), images and self-redrawing objects dim too, and
    undim() restores the originals. opacity defaults to DIM_OPACITY."""
    factor = DIM_OPACITY if opacity is None else opacity
    return [_FadeParts(m, factor) for m in mobs]


def undim(*mobs: Mobject) -> list[Animation]:
    """Bring dim()-ed mobjects back to their original opacities."""
    return [_FadeParts(m, 1.0, restore=True) for m in mobs]


def focus_on(eq: VMobject, *keep: Mobject | Iterable[Mobject], opacity: float | None = None) -> list[Animation]:
    """Dim everything in `eq` except the kept parts, at any depth: focus_on(eq, parts(eq, "{x}")),
    focus_on(eq, eq[0], eq[2]) or a single glyph eq[0][1]. Kept parts that were dimmed come back."""
    factor = DIM_OPACITY if opacity is None else opacity
    return [_FadeParts(p, 1.0, restore=True) if kept else _FadeParts(p, factor)
            for p, kept in _split_kept(eq, _ids_of(keep))]


def FlashAround(mob: Mobject, color=None, buff: float = SMALL_BUFF, stroke_width: float = 4,
                time_width: float = 1.0, run_time: float = 1.5, **kwargs) -> Animation:
    """ManimGL FlashAround: a tapered streak of light runs once around `mob`."""
    color = HIGHLIGHT if color is None else color
    rect = SurroundingRectangle(mob, buff=buff)
    rect.set_stroke(color, stroke_width).set_fill(opacity=0)
    rect.insert_n_curves(60)
    return ShowPassingFlashWithThinningStrokeWidth(rect, time_width=time_width, n_segments=12,
                                                   run_time=run_time, **kwargs)
