# Display names

Every user-facing name is **Title Case**: each word capitalized except the short words below, spaces kept, acronyms preserved (`2D Camera Width`, `Mesh Kind`, `3D (Havok)`, `Reload Scene`). Never sentence case, `2 d camera width` or a raw camelCase key. Identifiers stay as they are: catalog ids are dotted camelCase (`flow.event.beginPlay`), pin ids and codegen names camelCase (`deltaSeconds`, `onBeginPlay`).

- Event node titles read `Event Begin Play`, `Event On Hit`; class member names store only the body (`Begin Play`). Format typed or generated names with `formatEventMemberName` / `formatEventTitle` from `@haptic/editor-kit`.
- Run property keys and free-typed labels through `humanizePropertyLabel` so `2D`, `3D`, `UI` and `ID` stay acronyms. Hardcoded Inspector `label:` strings are written in Title Case.
- Scripting node `title` values (`Get Actor Location`, `Execute Script`), pin display names (`Delta Seconds`), buttons, menus and catalog titles follow the same rule.

## Short words

In a Title Case display name, these words are lowercase unless they are the FIRST word of the name: `to`, `by`, `of`, `at`, `for`, `per`, `via`, `as`, and `in` / `on` WHEN USED AS PREPOSITIONS. The last word is not exempt ("Cast to"). Words of four or more letters stay capitalized (`From`, `With`, `Into`, `Over`, `Along`, `Between`). Not lowercased: `in`, `on`, `off`, `out`, `up`, `down` used as states, directions or phrasal-verb particles ("Fade In", "Ease In Out", "Zoom Out", "Turn On", "Is On", "In" and "Out" as pin names, "On Success"/"On Finished" where On begins an event or callback name). Event titles: "Event Begin Play", "Event On Hit" keep "On" because the member name ("On Hit") starts with it; an output exec pin named "On Success" likewise. Articles and conjunctions (`a`, `an`, `the`, `and`, `or`) are lowercase in the middle of a name as well if any exist ("Compile and Content Errors" is already so). Acronyms and type names keep their case (`2D`, `ID`, `UI`, `Int`, `Bool`).

- Examples: `Convert to Color`, `Get All Actors of Class`, `Pixels per Unit`, `Switch on Int`, `Random Float in Range`, `Set Actor Hidden in Game`, `Expose on Spawn`, `Less or Equal`; but `Fade In Sound`, `Sign In`, `Bitwise Or` (the operation's name), `For Each Loop` (first word). `Onto` and `Into` are one word, never `on to` or `in to` (`Project Vector3 Onto Plane`).
- `lowercaseShortPrepositions` in `@haptic/editor-kit` applies the unambiguous part (`to`, `by`, `of`, `at`, `for`, `per`, `via`, `as`); `humanizePropertyLabel`, `formatEventTitle` and the catalog Title Case formatters call it. Write `in`, `on` and the articles and conjunctions by hand. `apps/editor/src/lib/display-names.test.ts` fails when a node title, pin name, asset type or settings label breaks the unambiguous part.
- Names of a project's own members keep their words as written: graph members as typed, and Code members (methods, fields, parameters, dispatchers) through `formatMemberName`, which capitalizes every word (`openBy` is `Open By`), so graphs and Play keep calling them by the same name.
- A saved graph keeps the titles its nodes were stamped with. Pins always show the catalog's name for their id at load (`withCatalogPinNames` in `apps/editor/src/services/graph-hydration.ts`). No migration rewrites documents.

## Fixed spellings

- `Post-Processing` (the noun, a feature or settings section) and `Post-Process` (the adjective: the Material Domain, `Post-Process Material`, `Post-Process Volume`) are hyphenated everywhere a name says them. `humanizePropertyLabel` writes them so, and the Material Domain names come from `materialDomainLabel` in `@haptic/core`.
- `TagContainer` is one word in every display name: the type, node titles (`Assign TagContainer`), pin type labels and docs.
- Type names read as pins show them (`docs/scripting/pin-types.md`): `Int` (never `Integer`) and `Bool` (never `Boolean`), `Float`, `String`, `Vector3`; node reference pages write a wildcard as `Any`. Ordinary prose about whole numbers may still say "integer". `apps/docs/src/node-page-types.test.ts` fails when a node page's Type column names a type pins never show.
- The object a node acts on (its subject input, which reads Self when unwired or reports an empty reference) is named `Target` on every node; an input with another role keeps its own name (`Other Actor`, the `Object` a Cast or Is Valid tests, the `Event` a timer runs). A Class input is named `Class`.
