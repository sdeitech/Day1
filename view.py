"""The HTML pieces of the UI: styles, number tiles, field table and highlighted source text.

Colours are see-through or follow the text colour, so everything works in light and dark mode.
Everything that comes from the user or the LLM goes through html.escape.
"""
import re
from html import escape

CSS = """<style>
.stMainBlockContainer {max-width: 1500px; padding: 2.6rem 2rem 3rem}
.x-head h1 {font-size: 1.65rem; font-weight: 700; margin: 0; padding: 0; line-height: 1.3}
.x-muted {opacity: .68; font-size: .875rem}
.st-key-input_panel, .st-key-output_panel {border-radius: 14px; padding: 1.25rem; background: var(--x-card)}
.x-title {display: flex; align-items: center; gap: .6rem; font-size: 1.1rem; font-weight: 650}
.x-title b {display: grid; place-items: center; width: 1.6rem; height: 1.6rem; border-radius: 50%;
            background: #4F46E5; color: #fff; font-size: .85rem}

/* The input stays in view while a long result is scrolled (only if it fits on the screen). */
@media (min-width: 900px) and (min-height: 760px) {
  .stColumn:has(.st-key-input_panel) {position: sticky; top: 3.5rem; align-self: flex-start}
}
@media (min-width: 900px) {.st-key-output_panel {min-height: 645px}}

.x-empty {text-align: center; padding: 4.5rem 1rem 5rem}
.x-empty .big {font-size: 2.6rem; line-height: 1.2}
.x-empty h3 {font-size: 1.1rem; padding: .6rem 0 .2rem; margin: 0}
.x-kinds {display: flex; gap: .8rem; flex-wrap: wrap; justify-content: center; margin-top: 1.4rem}
.x-kinds div {border: 1px solid rgba(128,128,128,.3); border-radius: 10px; padding: .7rem 1rem; font-size: .875rem; text-align: left}

.x-tiles {display: grid; grid-template-columns: repeat(auto-fit, minmax(115px, 1fr)); gap: .6rem}
.x-tile {border-radius: 10px; padding: .6rem .85rem; background: var(--c); border: 1px solid var(--c)}
.x-tile strong {display: block; font-size: 1.5rem; line-height: 1.25}
.x-tile span {font-size: .8rem; opacity: .85}
.extracted {--c: rgba(34,160,84,.17)}
.inferred {--c: rgba(234,170,8,.22)}
.missing {--c: rgba(225,60,60,.16)}
.optional {--c: rgba(128,128,128,.14)}

.x-scroll {overflow-x: auto}
.x-table {width: 100%; min-width: 520px; border-collapse: collapse; font-size: .9rem}
.x-table th {text-align: left; white-space: nowrap; font-size: .75rem; font-weight: 600; opacity: .65; padding: .4rem .6rem}
.x-table td {padding: .55rem .6rem; vertical-align: top; border: 0; border-top: 1px solid rgba(128,128,128,.2)}
.x-table tr, .x-table th {border: 0}
.x-table .name {width: 27%}
.x-table .in {padding-left: 1.5rem}
.x-table .group td {font-weight: 650; padding-bottom: .3rem}
.x-table .value {font-weight: 600; overflow-wrap: anywhere}
.x-table .null {font-weight: 400; font-style: italic; opacity: .6}
.x-table .note {font-size: .8rem; opacity: .72; margin-top: .15rem; overflow-wrap: anywhere}
.x-table .rejected {opacity: 1; font-weight: 500}
.x-table .pos {white-space: nowrap; font-variant-numeric: tabular-nums; font-size: .85rem}
.x-req {color: #e04848; font-weight: 700}
.x-pill {display: inline-block; white-space: nowrap; border-radius: 99px; padding: .1rem .6rem; font-size: .78rem;
         font-weight: 550; background: var(--c)}

.x-source {white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.85; font-size: .93rem;
           border: 1px solid rgba(128,128,128,.25); border-radius: 10px; padding: 1rem 1.1rem}
.x-source mark {color: inherit; border-radius: 4px; padding: .1rem 0; cursor: help}
.x-source mark.extracted {background: rgba(34,160,84,.32)}
.x-source mark.inferred {background: rgba(234,170,8,.42)}
</style>"""

WORDS = {"bp": "BP", "id": "ID", "kg": "(kg)"}


def styles(dark: bool) -> str:
    return CSS + f"<style>:root {{--x-card: {'rgba(255,255,255,.03)' if dark else '#fff'}}}</style>"


def header() -> str:
    return ('<div class="x-head"><h1>🔎 Extraction Agent</h1><span class="x-muted">'
            "Conversation in, structured data out. Every value is traced back to the words it came from.</span></div>")


def panel_title(number: int, title: str) -> str:
    return f'<div class="x-title"><b>{number}</b>{escape(title)}</div>'


def empty(icon: str, title: str, text: str, kinds: list[str] = ()) -> str:
    cards = "".join(f"<div>{escape(k)}</div>" for k in kinds)
    return (f'<div class="x-empty"><div class="big">{icon}</div><h3>{escape(title)}</h3>'
            f'<span class="x-muted">{escape(text)}</span><div class="x-kinds">{cards}</div></div>')


def css_class(field: dict) -> str:
    """extracted, inferred, missing (required) or optional (missing, but not required)."""
    return "optional" if field["status"] == "missing" and not field["required"] else field["status"]


def tiles(fields: list[dict]) -> str:
    labels = {"extracted": "Extracted", "inferred": "Inferred", "missing": "Required missing",
              "optional": "Optional missing"}
    classes = [css_class(f) for f in fields]
    return '<div class="x-tiles">' + "".join(
        f'<div class="x-tile {c if c in classes else "optional"}"><strong>{classes.count(c)}</strong><span>{label}</span></div>'
        for c, label in labels.items()) + "</div>"


def _readable(name: str) -> str:
    text = " ".join(WORDS.get(w, w) for w in name.split("_"))
    return text[:1].upper() + text[1:]


def label(path: str) -> tuple[str, str]:
    """(group, name) for people: "medications[0].dose" -> ("Medications 1", "Dose")."""
    path = re.sub(r"\[(\d+)\]", lambda m: f"_{int(m[1]) + 1}", path).replace("[]", "")
    group, _, name = path.rpartition(".")
    return _readable(group), _readable(name)


def full_label(path: str) -> str:
    return ": ".join(part for part in label(path) if part)


def _reason(reason: str) -> str:
    """The note for people: without the advice that the check gives to the LLM, and without saying a value twice."""
    reason = re.sub(r"(; (submit|give|copy|every value|quote other)|: copy it as written).*", "", reason, flags=re.S)
    return re.sub(r"^rejected ('.*?'): \1", r"rejected: \1", reason)


def table(fields: list[dict], with_audio: bool) -> str:
    rows, current = [], ""
    for f in fields:
        group, name = label(f["field"])
        if group and group != current:
            rows.append(f'<tr class="group"><td colspan="4">{escape(group)}</td></tr>')
        current = group

        star = ' <span class="x-req" title="required">*</span>' if f["required"] else ""
        shown = {True: "Yes", False: "No"}.get(f["value"], f["value"]) if isinstance(f["value"], bool) else f["value"]
        value = '<div class="value null">null</div>' if shown is None else f'<div class="value">{escape(str(shown))}</div>'
        if f["quote"] and f["quote"] != str(f["value"]):
            value += f'<div class="note">from “{escape(f["quote"])}”</div>'
        if f["reason"]:
            extra = " rejected" if f["reason"].startswith("rejected") else ""
            value += f'<div class="note{extra}">{escape(_reason(f["reason"]))}</div>'
        if f["occurrences"] > 1:
            value += f'<div class="note">these words occur {f["occurrences"]}× in the text</div>'

        position = "–" if f["start"] is None else f'{f["start"]} → {f["end"]}'
        if with_audio and f["audio_from"] is not None:
            position += f'<div class="note">🔊 {f["audio_from"]:g}–{f["audio_to"]:g} s</div>'
        rows.append(f'<tr><td class="name{" in" if group else ""}" title="{escape(f["field"])}">{escape(name)}{star}</td>'
                    f'<td>{value}</td><td><span class="x-pill {css_class(f)}">{f["status"]}</span></td>'
                    f'<td class="pos">{position}</td></tr>')
    return ('<div class="x-scroll"><table class="x-table"><thead><tr><th>Field</th><th>Value</th><th>Status</th>'
            f'<th>Start → end</th></tr></thead><tbody>{"".join(rows)}</tbody></table></div>')


def source_text(text: str, fields: list[dict]) -> str:
    """The source text with the quotes coloured by status. Quotes may overlap."""
    found = [f for f in fields if f["start"] is not None]
    edges = sorted({0, len(text), *(f["start"] for f in found), *(f["end"] for f in found)})
    parts = []
    for start, end in zip(edges, edges[1:]):
        piece = escape(text[start:end])
        here = [f for f in found if f["start"] <= start and f["end"] >= end]
        if here:
            status = "extracted" if any(f["status"] == "extracted" for f in here) else "inferred"
            title = escape("\n".join(f"{full_label(f['field'])} = {f['value']} ({f['status']}, {f['start']} → {f['end']})"
                                     for f in here))
            piece = f'<mark class="{status}" title="{title}">{piece}</mark>'
        parts.append(piece)
    return f'<div class="x-source">{"".join(parts)}</div>'
