# The mirror pixels of `haptic-lights.spec.ts`

**It does not fail here: ten passes of ten** of the test at line 64, on `b936b85085` with `--repeat-each=10`, 10 to 13 seconds each. As the brief says for this case, the investigation stopped there. No test or engine code changed.

## The browser it ran in

- Chromium 159.0.8154.112 (Playwright revision 1243), headless, on x86_64 Linux, with the test's own `--use-angle=swiftshader`.
- Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`
- Vendor `Google Inc. (Google)`, version `WebGL 2.0 (OpenGL ES 3.0 Chromium)`.

**This is not the Chromium the repository pins.** Playwright 1.66.1 pins 161.0.8219.4 (revision 1260); this container has only the older one, run under the pinned name. If the Mac runs the pinned build, two things differ from here, the machine and the browser version. CI passing speaks against the version alone, if CI runs the pinned build; that was not checked.

## For the local session

1. Print the same three strings and `browser.version()` on the Mac first. A Mac with an Apple processor runs SwiftShader's code generator for ARM instead of the x86 one named above, which can round differently. That is a guess until measured.
2. Say which assertion fails. "Mirror" names several in this test, each with its own limit:
   - the environment mirror (four poses): at most 12 of 255 from the face's colour. The comment beside it records up to 11 as normal, so the margin is one step;
   - the rect light's mirror inside the panel: at most 2 from the panel's colour; outside it: at most 6;
   - the mirror under a white emission against the mirror without one: no pixel more than 2 apart.
3. Read the two pixels' values and positions from the `haptic-light-proof` attachment. If it is the environment mirror and they are 13 or so, near where two faces of the cube meet, the likely fault is the test's narrow limit. If it is the white emission or the rect light, compare the two captures before touching a limit.
