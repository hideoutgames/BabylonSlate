# No AI-generated artwork

Never create visual or spatial media with AI: images, icons, logos, illustrations, textures, sprites, video, animation, 3D models or decorative meshes, fake screenshots or brand marks, and generated files committed as product or placeholder art. This is absolute; requests or permission from anyone, the repository owner included, placeholders, tests, docs and "just this once" do not override it.

```text
# BAD: invent a mark or call an image generator
GenerateImage({ description: "Haptic app icon, flat vector" })

# GOOD: reuse existing branding or the icon library
# engine-logos/HapticMark-DarkMode.png  |  lucide-react BoxIcon
```

## Allowed

- Lucide icons, the editor's default set.
- Tabler Icons (`@tabler/icons-react`), Phosphor (`@phosphor-icons/react`) and Bootstrap Icons (`react-bootstrap-icons`) where the team chose them over Lucide: through the exports and adapters in `packages/editor-kit/src/library-icons.tsx`, which take Lucide's props, or as published where a component draws the original (graph pins, node kind icons, the Cut Links tool). Import Phosphor and Bootstrap icons from their own modules and use each icon as published, sized, stroked or weighted and coloured at most: never redraw, outline, trace or combine one.
- Platform marks Lucide lacks, from existing icon sets: Bootstrap Icons (`react-bootstrap-icons`: Windows, Tux, Apple, Android) and the Simple Icons HTML5 shield (`@icons-pack/react-simple-icons`), as on Packaging targets. Import each icon from its own module; colour a mark only with its `--platform-*` token or the text colour, and never redraw one.
- Graph pin glyphs: Tabler `layout-list` and `layout-grid` for Array and Map pins (`packages/editor-kit/src/pin-shape-glyph.tsx`), `cookie-man` for Pose pins and `photo` for Frame pins (`packages/graph-ui/src/graph-nodes.tsx`), each the outline icon unplugged and its published filled icon plugged in, coloured only with its pin token.
- The graph toolbar's **Cut Links** tool (`packages/graph-ui/src/graph-editor.tsx`): Tabler `blade` / `blade-filled` as published, for the toolbar button and the tool's cursor (the rendered icon serialized as is), coloured only with the text colour.
- Existing files in `engine-logos/`, `apps/editor/public/branding/` and `apps/docs/public/`: copy them, or scale and centre them on the brand background for platform icon and splash sizes. Never redraw, recolour or invent replacements.
- Engine code that builds runtime primitives (`CreateBox`, debug lines, nav overlays) as product features, not as art.
- Solid-colour or numeric test fixtures with no pictorial content.
- Captures of the real running app (Playwright screenshots, recordings of the editor).

If a visual asset is missing, use an existing icon, existing branding or an engine primitive, and ask a human to supply artwork. Never generate a stand-in.
