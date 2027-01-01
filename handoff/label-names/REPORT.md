# Display names that keep their capitals

Branch `agent/label-names-s12c`, cut from `859684e809`. Checked at `97c0471150`; only this file came after it. It merges without conflict with `agent/assets-decisions-s12g`. `main` holds the earlier commits now, so merging the whole branch there gives one conflict, in `project-service.label-function.test.ts`: both sides added it. Picking the two commits below avoids that; the branch's version of the file is the newer one.

**All points of the fix round are in, except one that I confirmed is no fault and left as it is.** Nothing reads old data any more, no shown name is stored where an id gives it, and a test in the current format shows that changing the label function changes no behaviour.

## Follow-up round

| Commit | Point | What it does |
| --- | --- | --- |
| `0293662f59` | F1 | An event placed without a member gets one under its stored name |
| `97c0471150` | F2 | A folder moved to another content root has its Code classes' names from the first |

**F1.** Confirmed: with other labels, the event's Call ran nothing once the event was bound. The member takes the stored name now.

- **The Inspector had the same fault, and a worse one.** The first output given to such an event also renamed the event itself to its shown name. Both places use one function now, `withEventMember`.
- Three tests failed first: the bind and the Inspector with an event stored as `Zone 2 D`, and the label function test, which binds the event under other labels, saves, and plays it.

**F2.** Confirmed: the class's members had no names when storage failed between the two passes. The first pass makes the names from the stored header. The test makes the read of the moved source fail, and then asks the registry for the names.

## Fix round

### The history was rewritten

The fixture zip is in **no commit** of the branch, and neither is the migration. From `c07c16b981` on, every commit has a new id:

| Now | Before | What it does |
| --- | --- | --- |
| `1b306ff1f7`, `d19a6fe952`, `b0807c0ff7` | The same | The three cherry-picks, untouched |
| `8281a8acde` | `c07c16b981` | A Code header's names are made from its source's names. Without the zip and its test; message reworded |
| `5c159859a0` | `214b7163fb` | A dispatcher input's id comes from the source. Without the migration (B1); message reworded |
| `a07ed1e00d` | `70b1d01a9c` | A name all in capitals, unchanged |
| `2d9ee38564` | `b7950ea7b2` | A symbol keeps its letter, unchanged |
| `153d50e760` | `6550d7a911` | iOS and macOS, unchanged |
| `2c64bc6355` | `3be51ada94` | O'Brien, unchanged |
| `9f117ad6e9` | `84fb6cf533` | The display names rule, unchanged; S4 corrects it below |
| Gone | `468dc66be7` | It only touched the fixture's test |

New commits on top:

| Commit | Point | What it does |
| --- | --- | --- |
| `a509f50148` | B2 | A Code asset's file stores no name its ids give |
| `cbd13b974f` | B3 | The test that replaces the fixture |
| `8b0aa5816b` | S1 | `hohé2d` reads **Hohé 2D**, `высота2d` **Высота 2D** |
| `7b7674e4a6` | S3 | A letter whose capital is two letters keeps its form in every alphabet |
| `11b5ae26d3` | S2 | Dispatcher values without a label are numbered among themselves |
| `3cc87e0dee` | S4 | The rule says what holds |
| `fce3683845` | S5 | The Code page |
| `e84393a9cf` | S6 | Call Parent goes by the event's id |
| `5fa1516263` | S6 | Custom events run under their stored name |
| `4cc46fb088` | S6 | Async methods are looked up by id in the header |
| `4a2ec84646` | S6 | The dead fallback is gone |
| `8b116aaa33` | S6 | The label test also covers waiting for an async method |

### Blocking points

- **B1.** The migration, its calls, its imports and its clause in the reference are gone. What you listed to keep is kept.
- **B2.** The save leaves out the name of every method, field, dispatcher and input whose id gives it. It keeps a Return Value, a value without a label, and an interface's function with its pins. An open Code tab keeps its names in memory. A test reads the saved file's bytes and the registry's header side by side. The three phrases you named are gone.
- **B3.** `project-service.label-function.test.ts` builds the project you described through `ProjectService.saveDocument`, with each wire drawn on the pins the canvas shows. It plays it, starts the editor anew with a word in front of every label, and plays it again: with nothing saved, and with only the Code asset saved. The log is the same each time, and so are the graph's wires and typed values.
  - I checked that it fails for both faults you named. With wires on shown pin names, the dispatcher gives `0` and an empty text once the Code asset is saved. With stored header names trusted, the call gives `0`, the field `undefined`, and the Timeline's line is missing.
  - The editor is loaded anew on purpose. Within one process, a memo of parsed sources still holds the old labels; a changed function always comes with a new build.

### S6, point by point

- **Call Parent.** Confirmed: the second of two events named only in Cyrillic got none. It goes by the event's id now.
- **Custom events.** Confirmed in a played game: with other labels, **Call Parent** no longer reached the parent's event. Entries, Calls, overrides, Call Parent, Create Event and the clipboard now all use the name as it is stored, and only titles format it. No stored format changed. One existing test expected the stored name to be reformatted on load, which is the fault itself, so its expectation changed.
- **`headerCodeMethods`.** Confirmed, and it did not even need another label function: an `async` method that implements an interface function named **Open the door** was not known as async, so Code that forgot to await it got no warning.
- **`codeGraphCompileClasses`: no fault found, left as it is.** It compares names made by one function in one compile, and nothing is stored. An id alone would break a case that works: a graph Class's override of an async method has an id of its own, and a Call finds the two together by the name they share. The label test now plays a graph that waits for an async method, before and after the labels change, and fails when this list is emptied.
- **The fallback** in `asset-component-property-rows.ts` is gone.

### One correction to the review

`SRGB` alone stays **SRGB**, as any name all in capitals does. In a longer name it changes: `SRGB Color` reads **sRGB Color**. The rule uses that example.

## Every engine label that differs

Three passes made the list, each comparing the function before the three commits with the function now:

- **What the engine asks for.** The label functions recorded their input while every node page preview was drawn, every node was listed for every engine base class with its pins, and every engine enum member, structure field and component name was asked for. The tests of 230 panels, settings, dialogs and row files then ran the same way: 5,689 texts.
- **What the source writes.** All 2,218 rows and choices with a label in the editor's source.
- **Everything else.** Every text in 3,204 source files, to find what the first two missed.

These are shown:

| Where | Before | With the three commits | Now | Why it is better |
| --- | --- | --- | --- | --- |
| Sound Attenuation, Spatialisation | Hrtf | HRTF | HRTF | An acronym, as its page writes it |
| Get Effective Scalability, output pin | Cel Outline Color | CEL Outline Color | CEL Outline Color | As CEL is written everywhere else |
| Material **RGB to HSL**, output pin | Hsl | HSL | HSL | Matches the node's title |
| Material **HSL to RGB**, input pin | Hsl | HSL | HSL | The same |
| Material **Combine**, output pin | Xyzw | XYZW | XYZW | Its other two pins read XY and XYZ |
| Platform enum, in pins and lists | I Os | I OS | iOS | The product's name |
| Platform enum, in pins and lists | Mac Os | Mac OS | macOS | The product's name |

These differ inside the search of the Details panel and are never shown: CEL Shading, CEL Environment Strength, FSR Upscaling, and 14 section texts and hints. Both sides of the search go through the same function, so what it finds is unchanged.

The other texts the last pass found never go through these functions: file format markers, error codes, shader names, HTTP words, and hand-written headings and menus, which are shown as written. No node title, no component name, no Behaviour Tree card and no Material Anti-Aliasing row changes.

### Names that got worse, now fixed

The engine has two of these, iOS and macOS, which were wrong before as well. The rest are names an author can type:

| Typed | Before | With the three commits | Now |
| --- | --- | --- | --- |
| `GO TO DOOR` | Go to Door | GO to DOOR | GO TO DOOR |
| `µs` | µS | Μs (reads as mega) | µs |
| `λ1` | λ1 | Λ1 | λ1 |
| `αblend` | αBlend | Αblend | αblend |
| `ßwert` | ßWert | SSwert | ßwert |
| `სიჩქარე` (Georgian) | as typed | capitals Georgian does not use in titles | as typed |
| `o'brien` | O'Brien | O'brien | O'Brien |

### Left as it was

`numNPCs` read **Num Np Cs** and now reads **Num NP Cs**. Both are wrong, and it did not get worse. Reading a plural acronym as one word is a small further rule, if you want it.

## Checks

All on `97c0471150`, unless it says otherwise:

| Check | Result |
| --- | --- |
| Unit tests: changed files and their importers, every test of Code, classes, graphs, Play and export, the Feature Test, and the three that always run | 180 files, 3,634 passed, 1 skipped. The list was made anew, so the number differs from the last one |
| Docs page tests, with the documentation index and its examples | 13 files, 130 passed |
| Tooling | 315 passed |
| Browser specs: the three Code specs, custom events, copied class members, function tabs, Global Events, type editors, Scene scripts, value drops, Scene Layer class chain, delegates | 12 files, 27 passed, 1 skipped |
| Types: core, assets, editor-kit, scripting, runtime, the player, and the editor's four programs | Clean |
| ESLint on the changed files, public hygiene (tree, range and messages), docs build | Clean |
| A trial merge with `agent/assets-decisions-s12g`, not kept | No conflict. Types and 20 test files around what both change were last run at `8b116aaa33`: clean, 517 passed |

- **Browser version:** the project pins Chromium 1260; this machine has 1243, so the browser specs ran on that.
- **New tests' times:** the label test's four cases take about 7 s together and have a limit of 30 s, because each starts the editor twice. Every other new test takes well under 1.5 s.
- **Skills used:** writing-tests, wait-efficiently.
