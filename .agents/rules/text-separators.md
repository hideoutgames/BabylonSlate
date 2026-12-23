# No dot separators

Never put a dot between two texts: no middle dot (`·`) and no bullet (`•`), in labels, status lines, rows, tooltips, menus, chart readouts, reports, web pages or any other design, and no CSS `content` that draws one. The rule has no exceptions for tight spaces.

```text
# BAD
24 · Materials 2 on 2
Recording 1 · 04:01:19 PM · 6.0 s

# GOOD
24, materials 2 on 2
Recording 1 at 04:01:19 PM, 6.0 s
```

What to use instead, first match wins:

- Two facts of different kinds stand apart: their own column, line or element with a gap (`gap-2` or more), quieter text for the second. No character between them; where a screen reader or a copy runs them together, a plain space.
- A name and what it belongs to: parentheses, `HEAD (1a2b3c4)`, or a word, `Rock in assets / Props`.
- A name and its value: a colon, `Cost: 40 operations`.
- Several values in one sentence: commas, `40 operations, 2 texture samples`.
- A path through parts: `Hero › Event Tick`.

A dot stays where it is a character of its own: maths (`N·V`, `kg·cm/s²`), a search alias for the dot product, a font's characters. `scripts/dot-separators.test.mjs` fails on any other dot in the text of the apps, the packages and `docs/`, written as a character or as an entity.
