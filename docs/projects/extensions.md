# Extensions

Extensions are small JavaScript or TypeScript packages. Every extension can add editor commands that read and create assets and project code, place them in editor menus, add its own asset types, and draw its own controls in the **Inspector**. An extension with **Editor Only** turned off also adds a game library, content, Class graph nodes, Classes and enums, and its own kinds of graph to Play and packaged games.

For editor tools built with visual scripting instead of code, see [Editor Scripting](../scripting/editor-scripting.md).

## Engine and Project extensions

| Kind | Where | Notes |
| --- | --- | --- |
| Project extensions | **Project Settings > Project Extensions** | Live in the project. You can edit, enable and export them. |
| Engine extensions | **Engine Settings > Engine Extensions** | Copied into every new project. Existing projects keep their own copies. |

With a project open, turning **Enable *Extension Name* by Default** on or off in **Engine Settings > Engine Extensions** asks where the change applies:

| Choice | Changes |
| --- | --- |
| Engine Only | The default for new projects. |
| Project Only | The open project. An extension the project has no copy of is copied in. |
| Project & Engine | Both. |

Haptic asks only when the open project would change too, and when you turn an extension off it lists the project's assets that still use it. Without a project open, or when the project is already in that state, the switch changes only the default.

## Use an extension

1. Open **Project Settings > Project Extensions**.
2. Turn on **Enable** for the extension. Haptic asks you to confirm, because its code can change your project's assets and code, and a gameplay extension's code also runs in your game. Enable only code you trust.
3. The extension's commands appear as buttons in its row, and in the editor menus the extension adds them to. Choose one, fill in the fields and run it.

To turn an extension off, use the same switch. When assets outside the extension still use its content, Classes, enums or asset types, **Disable Extension** lists them and asks first. A game that needs a Class of an extension that is off does not start or export. When the Class is one the extension [declares](#classes), the message names the extension.

Rows also show **Experimental**, **Beta** and **Gameplay** badges, the version, dependencies and any errors. An extension whose dependency is missing, disabled or circular does not start.

## Trust project extensions

A project's own extensions, its [Editor Utility Objects](../scripting/editor-scripting.md), its [Code](../assets/code.md) assets, and its [Execute Script](../scripting/typescript.md#trusted-projects), [Open URL](../scripting/class/open-url.md) and [extension](#graph-nodes) nodes are code that came with the project, for example from a repository you cloned or a folder someone sent you. Haptic does not run them until you trust the project on this computer.

- When you open a project whose enabled extensions or registered Editor Utility Objects are not trusted, a banner says what is held back. It also appears, naming each node and its assets, when Play, Preview Build or packaging stops because of Execute Script, Open URL or extension nodes. Choose **Trust Project** to run them, or **Not Now** to keep working without them.
- You can trust a project, or take trust back, with **Trust This Project** in **Project Settings > Project Extensions** or under **Editor Utility Objects** in **Project Settings > General**. It is one switch for all three. Taking trust back stops extensions and Editor Utility Objects straight away.
- Until you trust the project, its extensions add no commands, its Editor Utility Objects do not start (the **Output Log** says why), and Play, Simulate, Preview Build and packaging stop with a message if a gameplay extension is enabled or what they would run contains Code assets, Execute Script, Open URL or extension nodes.
- Trust belongs to this computer and to the project's folder. A copy of the project in another folder, or a different project in the same folder, asks again. Projects you create from scratch in Haptic are trusted. Projects made from a template, cloned or opened from a folder are not.
- Pulling changes into a trusted project keeps it trusted, including any new extension code, Execute Script or Open URL nodes the changes bring. Review what you pull from people you do not know.
- Engine extensions always run: they come with Haptic or you added them to this computer yourself.
- Taking trust back does not remove an extension that was already copied into **Engine Settings > Engine Extensions**, for example with **Export to Engine Extensions**. Remove it there.

Trust a project only if you trust where it came from.

### What trusted code can reach

Extensions, Editor Utility Objects, Code assets and Execute Script are not sandboxed. In a trusted project they run inside the editor with the editor's own access:

- **Desktop app**: they can read your saved Git host sign-ins and your account session, reach the internet, and read and change your other projects in the Projects Folder and the extensions in **Engine Extensions**.
- **Web editor**: they can read and change every project the editor stores in this browser.

Engine extensions are copied into every new project, and a project you create in Haptic starts trusted, so an engine extension's code runs in each new project. Whether it starts enabled there is set by the extension itself: its **Enabled by Default** setting, which it carries in its archive and which you can change in **Engine Settings > Engine Extensions**.

## GLSL to Material

**GLSL to Material** is a bundled, Experimental extension, off by default. Its command converts fragment shader code into an editable Material.

1. Enable **GLSL to Material**, then choose its **GLSL to Material** command.
2. Enter a **Material Name** and the **GLSL Source**. Optionally name the variables to bind as **UV Variable** and **Time Variable**.
3. Run the command. The new Material appears in the Content Browser.

Unsupported code is reported before anything is created. See [Materials](../graphics/materials.md).

## Discord Rich Presence

**Discord Rich Presence** is a bundled, Experimental extension, off by default. It shows what the player is doing on their Discord profile, such as "Harbour Run, Lap 2", with your images and an elapsed timer.

It works in Windows, macOS and Linux games, and in Play in the Haptic desktop app, while Discord runs on the same computer. In every other editor you can still enable it and add its nodes; there, and in web and mobile games, the nodes do nothing and their **Error** says so. Web and mobile games do not carry its Discord code.

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), and upload the images you want to show under **Rich Presence > Art Assets**.
2. Enable **Discord Rich Presence** in **Project Settings > Project Extensions**.
3. In **Project Settings > Discord**, enter the **Application ID** from your application's **General Information** page. It is public, and Rich Presence needs no secret.
4. In your Game Instance graph, add **Start Discord Rich Presence**, then **Update Discord Rich Presence** whenever what the player does changes.

| Node | Does |
| --- | --- |
| **Start Discord Rich Presence** | Connects to Discord and clears any presence. **Connected** is false, with the reason in **Error**, when Discord is not running or the Application ID is wrong. The elapsed timer counts from here. |
| **Update Discord Rich Presence** | Shows **Details** and **State**, a **Large Image** and **Small Image** (the names of your Art Assets) with their hover text, the elapsed time, and a party of **Party Size** out of **Party Max**. Empty text and a party of 0 are left out. |
| **Clear Discord Rich Presence** | Removes the presence. Closing the game removes it too. |

Each node waits for Discord's answer, then sets its first output (**Connected**, **Updated** or **Cleared**) and **Error**. Text can be up to 128 characters, and image names up to 256.

## Dialogue

**Dialogue** is a bundled, Experimental gameplay extension, off by default. It adds Speaker and Dialogue assets, a Dialogue graph, and a **Dialogue Player** Class that runs a Dialogue and tells your Class graphs what to show. See [Dialogue](dialogue.md).

## Palette Converter

**Palette Converter** is a bundled, Experimental extension, off by default. It turns palette files from other tools into Haptic [color palettes](../editor/color-palettes.md). Haptic itself reads and writes only `.hpalette` files. Enable it, then choose a command from the **Settings** menu or from its row in **Project Settings > Project Extensions**:

| Command | Does |
| --- | --- |
| **Import Palette File…** | Asks for one or more palette files and adds each one to the project's color palettes. A message lists each palette it added, such as **Added palette "Sunset" with 16 colors.**, and says why any file was not added. |
| **Convert Palette File To .hpalette…** | Asks for one palette file and saves it as an `.hpalette` file named after the palette. The project does not change. |

| Format | Files | Notes |
| --- | --- | --- |
| GIMP | `.gpl` | Takes the palette name from its `Name:` line. Aseprite's `Channels: RGBA` files keep their alpha; other GIMP palettes have none. |
| Hex list (Lospec) | `.hex`, `.txt` | One color per line: `rrggbb`, `#rrggbb` or `rrggbbaa`. Lines starting with `;`, `//` or `# ` are comments. |
| Paint.NET | `.txt` | Files that start with the Paint.NET header. Colors are `aarrggbb`, so they keep their alpha. |
| Adobe Swatch Exchange | `.ase` | RGB, CMYK, Gray and LAB colors, with their names. A file with exactly one group is named after it. No alpha. |
| Adobe Color | `.aco` | RGB, HSB, CMYK, Lab and Grayscale colors, with their names when the file has them. Other color spaces, such as Pantone, are refused. No alpha. |
| JASC and RIFF | `.pal` | The palettes of pixel-art tools such as Aseprite and Pyxel Edit, and Windows palettes. No names. |
| Haptic | `.hpalette` | Read as Haptic reads it. |

- Haptic recognises a file by what it contains first, then by its extension, so a palette saved with an unusual extension still works.
- A palette is named after its file unless the file names it. A color without a name is named **Color**, **Color 2**…, and a palette whose name is taken gets a number, such as **Sunset 2**.
- CMYK, HSB and Lab colors are converted to the screen colors you work with. CMYK uses no color profile, so its colors only approximate print colors.
- A file can hold up to 4,096 colors. A file that is not a palette, holds no colors or more than that, or ends early is not added, and the message says why.

## Create an extension

1. In **Project Settings > Project Extensions**, choose **New Extension**.
2. Enter a **Display Name** and choose **Create**. **Edit Extension** opens.
3. Fill in the fields and write the code under **Code Files**, then choose **Save**. Saving reloads enabled extensions.

| Field | Description |
| --- | --- |
| Extension ID | Permanent ID. Read-only. |
| Display Name, Version, Author, Category, Description, Icon | How the extension is listed. |
| Experimental, Beta | Maturity badges. |
| Enabled by Default | Whether a project has the extension on until you use its switch there. |
| Editor Only | On by default. Turn it off to add a game library and content to Play and packaged games. See [Gameplay extensions](#gameplay-extensions). |
| Library Name | Shown when Editor Only is off. The name games use to reach the game library. |
| Appear in Content Browser | Shown when Editor Only is off, and off by default. Shows the extension's content folder in the Content Browser. |
| Extension Dependencies | Other extensions it needs. |
| Contributions | What the extension adds to the editor, as JSON. See [Project Settings](#project-settings), [Menus](#menus), [Asset types](#asset-types), [Graph nodes](#graph-nodes), [Enums](#enums), [Classes](#classes) and [Graph types](#graph-types). |
| Code Files | Chooses the file the code editor shows. **New Code File** and **Add Code File** add files; **Remove Code File** removes an added file. |

### Code files

Each extension is a folder in the project's `extensions` folder:

| File or folder | Holds |
| --- | --- |
| `extension.json` | The settings above. |
| `index.ts` | The editor entry. |
| `game.ts` | The game entry, for gameplay extensions. Haptic creates it when you turn Editor Only off and save. |
| `code/` | Files you create with **New Code File** or add with **Add Code File**: `.ts`, `.tsx`, `.js` or `.jsx`. Two names cannot differ only by case. |
| `assets/` | Content for gameplay extensions. |

You can edit code files in the **Edit Extension** dialog or open the folder in another code editor. Haptic reads the files again when it reloads extensions, when Play starts and when you export.

Files import each other with relative paths, such as `import { clamp } from "./code/math";`. You can leave out `.ts`, `.tsx`, `.js` and `.jsx`, import a `.ts` or `.tsx` file by its `.js` name, and import a folder's `index` file by the folder name. Imports of packages or of files outside the extension are not supported. Type-only imports are ignored, so they can name anything.

`.tsx` and `.jsx` files can use JSX for [property editors and node bodies](#custom-property-editors):

- JSX builds elements with the React that the editor uses, which `haptic:editor-ui` provides. Do not import `react` or `react-dom`; an import of either stops the extension with a message pointing at `haptic:editor-ui`.
- Only editor code can use JSX or `haptic:editor-ui`. A game entry that imports it, or a file it imports that uses JSX, stops Play and export with an error naming the file.

### Writing the code

The editor entry exports an `activate(api)` function. It can be `async` and can return a cleanup function that runs when the extension stops. Dynamic `import()` is not supported.

`activate` and the cleanup function each have 10 seconds. An extension that has not finished starting by then is stopped, and Project Settings says so; turn it off and on again to retry. Do slow work, such as asking a server, in a command, or start it without waiting for it.

TypeScript is accepted without type checking: Haptic removes the types and keeps your code on the same lines, so errors point at the line you wrote. A few TypeScript features work differently:

- `namespace` blocks with values are not supported. Use modules instead; type-only namespaces are fine.
- A `const enum` works like an ordinary `enum`.
- Decorators are not supported.
- Imports used only as types are removed, so they can name anything.

| API | Use |
| --- | --- |
| `api.registerCommand({ id, title, description, fields, execute })` | Add a command button. `fields` use the [field types](#field-types). `execute(values, context)` receives each field's value and, when the command runs from a [menu](#menus), what the menu was opened on. The text it returns is shown when the command completes. |
| `api.settings.get()` / `api.settings.onChange(listener)` | Read the extension's [Project Settings](#project-settings) values, and run `listener` when they change. `onChange` returns a function that stops it. |
| `api.assets.list()` | List the project's assets. |
| `api.assets.read(path)` | Read an asset document. |
| `api.assets.create(path, { type, name, payload })` | Create an asset under `assets/`. Fails if the path exists. An [extension asset type](#asset-types) is written as `extension.<Extension ID>.<id>`. |
| `api.assets.update(path, document)` | Change an asset. Close its tab first. |
| `api.code.read(path)` / `api.code.write(path, source)` | Read or write `.ts`, `.tsx`, `.js` and `.jsx` files under `code/`. |
| `api.ui.registerPropertyEditor(id, Component)` / `api.ui.registerNodeBody(id, Component)` | Show your own React components in the Inspector and in graph nodes. See [Custom property editors](#custom-property-editors). |
| `api.materials.convertGlsl(source, options)` | Convert GLSL to a Material document without saving it. |
| `api.files.open({ extensions, multiple })` | Ask the person for files, such as `{ extensions: [".gpl"], multiple: true }`. Resolves to `[{ name, bytes }]`, with every byte as a `Uint8Array`, or `[]` when they cancel. iPhone and iPad offer every file, so check what you get. |
| `api.files.save(name, data, type)` | Save text or a `Uint8Array` as a file, the way Haptic saves exports. Resolves to `"saved"`, `"downloaded"`, `"shared"` or `"cancelled"`. |
| `api.palettes.list()` | The project's [color palettes](../editor/color-palettes.md): `[{ id, name, swatches: [{ id, name, color }] }]`, with colors as `[r, g, b, a]` from 0 to 1. Changing the list changes nothing. |
| `api.palettes.add({ name, swatches: [{ name, color }] })` | Add a palette to the project and return its ID. It gets new IDs, a name no other palette has, and **Color**, **Color 2**… for swatches without a name. Each call is one Project Settings change. |
| `api.palettes.serialize(palette)` / `api.palettes.parse(text)` | Write a palette as `.hpalette` text, or read one: `{ ok: true, palette }` or `{ ok: false, error }`. |
| `api.log(message)` | Write a message to the editor's diagnostics. |

```js
export function activate(api) {
  api.registerCommand({
    id: "count-assets",
    title: "Count Assets",
    fields: [{ id: "type", label: "Type", type: "text", default: "Material" }],
    async execute(values) {
      const assets = await api.assets.list();
      return `This project has ${assets.filter((asset) => asset.type === values.type).length} ${values.type} assets.`;
    },
  });
}
```

Extensions run as trusted code, not in a sandbox. Disabling an extension, editing it or closing the project stops it, any command it is still running included, and removes its commands. You can start Play while a command waits, for example for a file.

## Project Settings

An extension can add its own category to **Project Settings**. Write it under **Contributions** in **Edit Extension**, or as `contributes` in `extension.json`. The category appears in the **Miscellaneous** group while the extension is enabled, under the title you choose, and **Search settings** finds its fields.

```json
{
  "settings": {
    "title": "Weather",
    "sections": [
      {
        "id": "general",
        "title": "General",
        "fields": [
          { "id": "region", "label": "Region", "type": "text", "default": "North" },
          { "id": "rain", "label": "Rain Chance", "type": "number", "min": 0, "max": 1, "default": 0.25 },
          { "id": "storms", "label": "Storms", "type": "toggle", "hint": "Adds lightning to heavy rain." }
        ]
      }
    ]
  }
}
```

- Values are saved in the project, so each project keeps its own.
- Editor code reads them with `api.settings`.
- Game code of a [gameplay extension](#gameplay-extensions) imports them: `import { settings } from "haptic:extension";`. The game receives the values the project had when Play started or the game was exported.
- Values are stored in the project file and ship with games, so never put passwords or private keys in them.

### Field types

Settings and command fields share these types. Each field has an `id`, a `label`, an optional `hint` (shown as the label's tooltip) and an optional `default`.

| Type | Value | Options |
| --- | --- | --- |
| `text` | Text on one line | `required` stops a command while it is empty |
| `multiline` | Text on several lines | `required` |
| `code` | Code with highlighting | `language`: `javascript` or `glsl`; `required` |
| `number` | A number | `min`, `max`, `integer`, `unit` |
| `toggle` | On or off | |
| `choice` | One of a list | `options`: a list of `{ "value", "label" }` |
| `asset` | An asset's ID, or `null` for none | `assetTypes`: the asset types it accepts; empty or left out accepts any |
| `vector2` | Two numbers, `[x, y]` | `unit`; the default is `[0, 0]` |
| `vector3` | Three numbers, `[x, y, z]` | `unit`; the default is `[0, 0, 0]` |
| `color` | Red, green, blue and alpha from 0 to 1, `[r, g, b, a]` | The default is white, `[1, 1, 1, 1]` |
| `list` | A list of values, or of items with several fields | `item` or `fields`, `labelField`, `minItems`, `maxItems`, `editor` |
| `custom` | Any JSON value | `editor`: the [property editor](#custom-property-editors) that shows it |

```json
[
  { "id": "portrait", "label": "Portrait", "type": "asset", "assetTypes": ["Texture"] },
  { "id": "offset", "label": "Offset", "type": "vector2", "default": [0, 8], "unit": "px" },
  { "id": "spawn", "label": "Spawn", "type": "vector3", "default": [1, 2, 3] },
  { "id": "tint", "label": "Tint", "type": "color", "default": [1, 0.8, 0.6, 1] },
  { "id": "tags", "label": "Tags", "type": "list", "item": { "type": "text", "default": "tag" }, "maxItems": 4, "default": ["intro"] },
  {
    "id": "choices", "label": "Choices", "type": "list",
    "fields": [{ "id": "text", "label": "Text", "type": "text" }],
    "labelField": "text",
    "default": [{ "text": "Yes" }, { "text": "No" }]
  },
  { "id": "rating", "label": "Rating", "type": "custom", "editor": "stars", "default": 3 }
]
```

- **Asset types** are written as the Content Browser's asset types are stored, such as `Texture`, `Sound` or `Material`. An extension's own asset type is `extension.<Extension ID>.<id>`.
- **Lists** hold single values of the field `item` describes (it may leave out `id` and `label`), or, with `fields`, items of several fields. Each item of a `fields` list keeps an `id` of its own, so it keeps its identity when items move. Haptic gives a new item the next free `item-1`, `item-2`… ID; no item field may be called `id`. `labelField` names the field whose text labels an item.
- A list cannot hold another list, but it can hold `custom` fields. A list starts with `minItems` items of defaults when it has no `default`, and Haptic keeps it between `minItems` and `maxItems`.
- With `editor`, a list shows that [property editor](#custom-property-editors) in place of the built-in list. Its value is still the list, so items keep their IDs and the limits still apply.
- **Search settings** finds list and custom fields by their label, and opens their category.

## Menus

An extension can add its commands to editor menus. List them under `menus` in **Contributions**:

```json
{
  "menus": [
    { "menu": "contentBrowser.asset", "command": "inspect", "title": "Inspect Asset" },
    { "menu": "outliner.actor", "command": "inspect" }
  ]
}
```

- `command` is the `id` of a command the extension registers. The entry appears only while the extension runs and has registered that command.
- `title` is the entry's label. Without it, the entry uses the command's title.
- Entries appear after the menu's own items, with the extension's icon, in the order of the extensions and of their `menus` list. A command can be listed in several menus, but only once per menu.
- A command with fields opens its dialog first. A command without fields runs at once, and its returned text or its error is shown in a message.

| `menu` | Where | `context` |
| --- | --- | --- |
| `settings` | The **Settings** menu in the toolbar | `{}` |
| `debug` | The **Debug** menu next to **Play** | `{}` |
| `contentBrowser.asset` | The context menu of assets in the **Content Browser** | `{ assets: [{ path, type, name, guid }] }` |
| `contentBrowser.folder` | The context menu of folders in the **Content Browser** | `{ folders: [path] }` |
| `contentBrowser.empty` | The context menu of empty space in the **Content Browser** grid | `{ folder }`: the folder being shown |
| `outliner.actor` | The context menu of actors in the **Outliner** | `{ scene, actors: [{ id, name, classId }] }` |
| `outliner.folder` | The context menu of a folder in the **Outliner** | `{ scene, folder: { id, name } }` |
| `viewport` | The viewport's context menu | `{ scene, actors: [{ id, name, classId }] }`: the selected actors |
| `graph.node` | The context menu of a node in a graph | `{ asset, graphId, node: { id, type } }` |

Context menus open with a right-click, or a long-press on touch. Asset and folder entries appear when the selection holds only assets or only folders. `scene` and `asset` are asset paths. The `context` is a copy, so changing it changes nothing in the editor; use `api.assets` to make changes.

```js
export function activate(api) {
  api.registerCommand({
    id: "inspect",
    title: "Inspect",
    execute(values, context) {
      const names = (context.assets ?? context.actors ?? []).map((item) => item.name);
      return names.length > 0 ? names.join("\n") : "Nothing selected.";
    },
  });
}
```

## Asset types

An extension can add its own asset types. Declare them under `assetTypes` in **Contributions**:

```json
{
  "assetTypes": [
    {
      "id": "preset",
      "title": "Weather Preset",
      "category": "Weather",
      "description": "Rain, wind and fog for one kind of weather.",
      "iconKey": "Sparkles",
      "editorOnly": false,
      "sections": [
        {
          "id": "sky",
          "title": "Sky",
          "fields": [
            { "id": "rain", "label": "Rain Chance", "type": "number", "min": 0, "max": 1, "default": 0.5 },
            { "id": "storms", "label": "Storms", "type": "toggle" }
          ]
        }
      ]
    }
  ]
}
```

- While the extension is enabled, **New Asset** in the Content Browser lists the type under its `category` (the extension's name if none). The new asset holds every field's default and opens at once.
- The asset's **Inspector** shows the type's sections. Fields use the [field types](#field-types), and each field's value is saved in the asset.
- `iconKey` names one of the icons the extension's **Icon** field offers, such as `Sparkles`. Without it, the type uses the extension's icon.
- Assets are ordinary `.hasset` files, named after the asset. They stay in the project when the extension is disabled or removed, but cannot be edited until an enabled extension declares their type again.
- `editorOnly` is on unless you turn it off. Editor Only assets never reach games.
- With `graph`, the type's assets are graphs of one of the extension's [graph types](#graph-types). Such a type always reaches games, so it cannot be Editor Only. Its `sections` may be left out, and none of its fields may have the id `graph`.
- Saving an asset records the assets its `asset` fields name, so **Show References** lists them and deleting one lists the asset under **Referenced by**. An extension's own gameplay assets always ship with the game. Other assets an `asset` field names do not ship because of it: add their folder to **Project Settings > Export > Always Package Folders** if the game needs them.

### Assets in games

With `editorOnly` off, a [gameplay extension](#gameplay-extensions)'s game code reads every asset of the type in the project:

```js
import { assets } from "haptic:extension";

export function wettest() {
  return Math.max(...assets.list("preset").map((asset) => asset.values.rain));
}
```

| Call | Returns |
| --- | --- |
| `assets.list()` | Every asset of the extension's gameplay types, as `{ guid, name, type, values }`. `type` is the asset type's `id`. |
| `assets.list(type)` | The assets of one asset type. |
| `assets.get(guid)` | One asset, or `null`. |

- Assets ship with the game whether or not anything else uses them. Play uses the values open tabs show, saved or not; Preview Build and packaged games use saved values.
- The values are read-only. A field the extension no longer declares is left out, and a missing value takes its default.
- An Editor Only extension has no game library, so its gameplay asset types do not reach games. Project Extensions lists this as a diagnostic.

## Custom property editors

An extension can draw its own controls for a field, and its own content inside the nodes of its [graph types](#graph-types). Write them as React components in `.tsx` or `.jsx` files, and register them when the extension starts:

```tsx
// code/stars.tsx
import { Button, Icon } from "haptic:editor-ui";

export function Stars({ value, onChange, readOnly }) {
  return (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map((star) => (
        <Button key={star} size="icon-xs" variant={star <= value ? "default" : "ghost"} disabled={readOnly}
          aria-label={`${star} Stars`} onClick={() => onChange(star)}>
          <Icon name="Star" />
        </Button>
      ))}
    </div>
  );
}
```

```ts
// index.ts
import { Stars } from "./code/stars";

export function activate(api) {
  api.ui.registerPropertyEditor("stars", Stars);
}
```

A field shows the editor when it names it: `{ "id": "rating", "label": "Rating", "type": "custom", "editor": "stars", "default": 3 }`. A `list` field can name one too.

| Call | Registers |
| --- | --- |
| `api.ui.registerPropertyEditor(id, Component)` | A property editor. `custom` and `list` fields name it with `editor`. |
| `api.ui.registerNodeBody(id, Component)` | A node body. [Graph type](#graph-types) nodes name it with `body`. |

- IDs belong to the extension, so two extensions can use the same ID. Each ID can be registered once; both calls return a function that removes the component.
- Components registered while `activate` runs appear once it finishes. Disabling or reloading the extension, or closing the project, removes them.
- A property editor receives `{ value, onChange(value), field, readOnly }`: the field's value, a function that stores a new one, the field as the manifest declares it, and whether the field can be edited. A list field's new value is checked as a list: new items get their IDs, and `minItems` and `maxItems` still apply.
- A node body receives `{ nodeId, type, fields, readOnly }`: the node's ID, its node type's `id` and its field values. It is shown below the node's pins and cannot change the node. When an asset that one of the node's `asset` fields names is saved, renamed or deleted, the body starts again, so what it reads with `api.assets` when it starts stays right.
- While an editor is not registered, or after it fails, its field shows **Property editor *id* is not available.** A list field keeps its built-in list below the message, so its items stay editable. A node body that fails shows **Node body *id* is not available.** in its node. Registering the component again brings it back.
- Property editors work in Project Settings, command dialogs, the asset **Inspector** and graph node fields.

### The haptic:editor-ui module

Editor code imports the editor's React and its controls from `haptic:editor-ui`:

| Export | What it is |
| --- | --- |
| `React`, `createElement`, `Fragment`, `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef` | React, as the editor uses it. |
| `Button`, `Input`, `Textarea`, `Switch`, `Checkbox`, `Label`, `Badge`, `Separator` | The editor's basic controls. |
| `Select`, `SelectContent`, `SelectGroup`, `SelectItem`, `SelectLabel`, `SelectSeparator`, `SelectTrigger`, `SelectValue` | The editor's drop-down list. |
| `PropertyGrid`, `PropertySectionTitle`, `NumericDragField`, `ColorField`, `LabelHint`, `EntryListEditor` | The rows, number and color fields, label tooltips and reorderable lists of the **Inspector**. |
| `AssetField({ value, onChange, assetTypes, label, disabled })` | An asset picker. `value` is an asset ID or `null`. |
| `FieldList({ fields, values, onChange(fieldId, value), disabled })` | Fields written as in `extension.json`, drawn as the **Inspector** draws them, `custom` fields with your editors included. |
| `Icon({ name })` | One of the icons `iconKey` accepts, such as `Star` or `Plus`. |

- `.tsx` and `.jsx` files use it without importing anything, through `haptic:editor-ui/jsx-runtime`.
- Style elements with the controls' own options (`size`, `variant`) and with class names the editor already uses; class names it does not use have no style.
- It is available only in editor code. Game code cannot import it.

## Graph nodes

A [gameplay extension](#gameplay-extensions) can add nodes to Class graphs. Each node calls a function its game entry exports. Declare them under `nodes` in **Contributions**:

```json
{
  "nodes": [
    {
      "id": "setPresence",
      "title": "Set Presence",
      "category": "Presence",
      "description": "Shows what the player is doing.",
      "call": "setPresence",
      "hosts": ["GameInstance"],
      "inputs": [
        { "id": "details", "name": "Details", "type": "string", "default": "In Menus" },
        { "id": "party", "name": "Party Size", "type": "int", "default": 1 }
      ],
      "outputs": [{ "id": "ok", "name": "Success", "type": "bool" }]
    }
  ]
}
```

```js
export function setPresence(details, party) {
  // Inputs arrive as arguments in the order they are listed.
  return true;
}
```

- The node's inputs are the function's arguments, in order. With one output, the node outputs what the function returns. With several, it reads each output's `id` from the object the function returns.
- `pure` makes a node without execution pins, evaluated where its outputs are read. `latent` makes the node wait for the promise the function returns before it continues.
- `hosts` lists Classes whose graphs offer the node, including their child Classes. `["GameInstance"]` limits it to Game Instance graphs. Without `hosts`, every Class graph offers it.
- Pin types are written as in [Pin types](#pin-types): a built-in type, an object of a Class, an asset, an enum or an array of one of these. Inputs of `bool`, `int`, `float` and `string` can have a `default`.
- Nodes appear in **Add Node** under their `category` (the extension's name if none) while the extension is enabled and **Editor Only** is off. Editor Scripting graphs and Animation Graphs do not offer them.
- If the extension is disabled, set to Editor Only or removed, graphs keep its nodes, and **Compiler Results** lists each one as an error until the extension returns or you delete the node.
- Every extension node, from a project extension or an Engine Extension, calls extension code, so it runs only in a [trusted project](#trust-project-extensions). In a project this computer does not trust, Play, Simulate, Preview Build and packaging stop with a message naming the node.

## Pin types

The pins of [graph nodes](#graph-nodes), and the properties, event pins and function pins of [Classes](#classes), name their type with the same keys:

| Write | Type |
| --- | --- |
| `"type": "bool"` | A built-in type: `bool`, `int`, `float`, `string`, `vec2`, `vec3`, `vec4`, `rotator`, `quat`, `transform` or `color`. |
| `"type": "object", "class": "DialoguePlayer"` | A reference to an object of a Class: an engine Class such as `Actor`, a project Class by its class ID, or a Class an extension declares by its `id`. |
| `"type": "asset", "assetType": "dialogue"` | An asset of one type: the `id` of one of the extension's own gameplay [asset types](#asset-types), or a Content Browser type such as `Texture`. |
| `"type": "enum", "enum": "dialogueState"` | A member of an enum: the `id` of one of the extension's own [enums](#enums), or the ID of a project or engine enum. |
| `"type": "array", "of": "string"` | An array of one of the types above. `of` is a type name, or an object such as `{ "type": "enum", "enum": "dialogueState" }`. Arrays cannot hold arrays. |

- An asset type of the extension's own must be a gameplay type: an Editor Only one never reaches games, so the manifest is refused.
- An unknown type, or a missing `class`, `assetType`, `enum` or `of`, is a manifest error that names the pin.
- In game code an object is the engine object, an asset its ID, an enum value its member's name, and an array a JavaScript array.

## Enums

A [gameplay extension](#gameplay-extensions) can declare enums. Declare them under `enums` in **Contributions**:

```json
{
  "enums": [
    { "id": "mood", "displayName": "Mood", "members": [{ "name": "Calm" }, { "name": "Angry" }] }
  ]
}
```

- While the extension is enabled and **Editor Only** is off, the enum is offered wherever project enums are: a variable's or pin's **Enum Type**, **Switch on Mood**, **Equal Mood**, **Make Mood**, **Mood to String** and the other enum nodes in **Add Node**.
- `id` starts with a letter and uses letters, digits, `_` or `-`. An enum needs at least one member, and member names are unique.
- Values are the members' names, in game code too.
- An enum is not an asset you can open or change in the editor: edit the manifest instead.

## Classes

A [gameplay extension](#gameplay-extensions) can declare Classes whose objects your graphs create and use, with properties, events and functions that its game code implements. Declare them under `classes` in **Contributions**:

```json
{
  "enums": [{ "id": "mood", "displayName": "Mood", "members": [{ "name": "Calm" }, { "name": "Angry" }] }],
  "classes": [
    {
      "id": "Talker",
      "displayName": "Talker",
      "properties": [
        { "id": "line", "displayName": "Line", "type": "string", "required": true },
        { "id": "mood", "displayName": "Mood", "type": "enum", "enum": "mood", "default": "Calm" }
      ],
      "events": [
        { "id": "onSaid", "displayName": "On Said", "pins": [{ "id": "text", "name": "Text", "type": "string" }] }
      ],
      "functions": [
        { "id": "say", "displayName": "Say", "call": "say",
          "inputs": [{ "id": "loud", "name": "Loud", "type": "bool", "default": false }],
          "outputs": [{ "id": "said", "name": "Said", "type": "bool" }] },
        { "id": "getMood", "displayName": "Get Mood", "category": "Mood", "call": "getMood", "pure": true,
          "outputs": [{ "id": "mood", "name": "Mood", "type": "enum", "enum": "mood" }] }
      ]
    }
  ]
}
```

```js
import { objects } from "haptic:extension";

export function say(self, loud) {
  const line = objects.require(self, "line");
  objects.fire(self, "onSaid", { text: loud ? line.toUpperCase() : line });
  return true;
}

export function getMood(self) {
  return objects.get(self, "mood");
}
```

| Key | Use |
| --- | --- |
| `id` | The class ID: what Class pickers show, and what `object` pins name. It starts with a letter or `_` and uses letters, digits and `_`. |
| `displayName` | The name its nodes and messages use. |
| `properties` | Variables of each object: `{ "id", "displayName", "type", "required"?, "default"? }`. The variable is named by `displayName`. A `default` can be given to `bool`, `int`, `float`, `string` and enum properties. |
| `events` | Events the game code fires: `{ "id", "displayName", "pins" }`. Pins are `{ "id", "name", "type" }`, with no default. |
| `functions` | Functions your graphs call: `{ "id", "displayName", "category"?, "call", "pure"?, "latent"?, "inputs"?, "outputs"? }`, with `call`, `pure`, `latent` and pins as for [graph nodes](#graph-nodes). |

- `required` makes a property a required input of **Create Object** (below). A required property cannot have a `default`.
- Member IDs are JavaScript names, unique across a Class's properties, events and functions. Two members cannot have the same display name, and pin names are unique within each function and each event.
- A function pin cannot be named `exec` or `then`, which are its execution pins.

### Classes in the editor

While the extension is enabled and **Editor Only** is off, each Class is a Class of parent Object, as if it were a project Class:

- **New Asset > Class** lists it under **Object** as a **Parent Class**. Your Class then has its properties, events and functions as inherited members, all on Self.
- **Create Object** offers it on **Class**. A required property is an input on the node that must be connected or set: left empty, it is an error in **Compiler Results**. Other properties keep their `default`.
- Variables and function pins can hold its objects: pick it as the Class of an **Object** variable.
- **Add Node** offers, for each property, **Get** and **Set** rows; for each event, **Bind Event to**, **Unbind Event From**, **Unbind All Events From** and **Assign**, but never a Call, since only the game code fires it; and for each function, a row named after the function with a **Target**, which is Self in your own subclass. From another Class, drag from an object of the Class, or turn off **Context Sensitive**, to see them.
- A pure function's Call has no execution pins; a `latent` one waits for the promise its code returns.

The Class and its enums are not in the Content Browser, and you cannot open or change them: opening one says ***Name* is declared by an extension and has no graph to edit.**, and a change to one is refused with **Extension classes and enums are read-only.** Edit the manifest instead; enabled extensions reload when you save it, and graphs that use the Class follow.

Limits:

- Classes and their members have no description or icon of their own.
- A subclass cannot change a property's default: inherited variables are read-only in the **Class** window. Set the value on **Create Object**, or with its **Set** node.
- Every Call of a Class function runs extension code, so Play, Preview Build and packaging need a [trusted project](#trust-project-extensions). The message names the functions as Extension nodes.

**Project Extensions** reports these problems on the extension's row:

| Message | Means |
| --- | --- |
| "*Name*" is Editor Only, so its classes and enums do not appear. Turn off its Editor Only to use them. | Turn off **Editor Only**. |
| "*Name*" declares class "*id*" with an engine class name, so it is not generated. Choose another id for it. | The Class is not added. |
| "*Name*" declares class "*id*", which *path or extension* also uses. Rename one of them. | A project Class, or another extension's Class, already uses the ID. |

## Objects in game code

The game entry implements a Class's functions, and reads and writes its objects through `objects` from `haptic:extension`.

Each function in `functions` calls the export named by its `call` with the object first, then its inputs in the order they are declared: `export function say(self, loud)`. As for graph nodes, one output takes the return value, several read each output's `id` from the returned object, and a `latent` function returns a promise.

| Call | Does |
| --- | --- |
| `objects.fire(object, event, values)` | Fires the event `event` (its `id`) of `object`. `values` holds the event's pins by pin `id`; a pin left out is `undefined`. Every bound event runs before `fire` returns. |
| `objects.get(object, property)` | The value of the property `property` (its `id`). |
| `objects.set(object, property, value)` | Sets it. |
| `objects.require(object, property)` | As `get`, but throws ***Class*: *Property* is not set. Set it on the Create Object node, or with Set *Property*, before this call.** when the value is empty: `null`, `undefined` or `""`. |

- `object` is also an object of a Class that extends the extension's Class.
- `objects` throws, with the message starting **Extension library *libraryName*:**, when it is used outside a running game (**objects is available only while a game runs.**), on a value that is not such an object (**that value is not an object of a class this extension declares.**), or with an ID the Class does not declare (**class *Name* declares no event *id*.**, **class *Name* declares no property *id*.**).
- An error thrown by a function stops the graph that called it, and the **Output Log** shows it.
- Keep each object's own state in a `WeakMap` keyed by the object, so it goes when the object does:

```js
const runs = new WeakMap();
export function start(self) { runs.set(self, { step: 0 }); }
export function step(self) { const run = runs.get(self); if (run) run.step += 1; return run?.step ?? 0; }
```

- When Play stops, `objects.fire` does nothing, and promises your code is still waiting on are dropped. There is no call when the game stops.

## Gameplay extensions

Turn off **Editor Only** to make a gameplay extension. While it is enabled:

- Its game entry loads before your game's scripts in Play, Preview Build and packaged games.
- Everything the game entry exports becomes its game library. [Execute Script](../scripting/typescript.md) nodes call it as `extensions.<Library Name>`.
- Its `assets` folder joins the project's content. You can use those assets in pickers, scenes and scripts, and the game packs the ones it reaches, as it does with project assets.

A game entry for an extension with the Library Name `weather`:

```js
export function rainChance(humidity) {
  return Math.min(1, humidity / 80);
}
```

An Execute Script node with the input **humidity** and the output **chance** calls it:

```js
chance = extensions.weather.rainChance(humidity);
```

- Libraries load after the extensions they depend on. A game entry can use those libraries through `extensions` too.
- A syntax error or an import that cannot be found stops Play and export, naming the file and line.
- Two enabled gameplay extensions cannot share a Library Name. Play and export stop and name them.
- A library that fails to load is reported in the session report, and the game runs without it.
- The game entry runs in the game, not the editor, so it has no `api`.
- **Appear in Content Browser** shows the extension's content folder in the Content Browser tree, whatever **Show Plugin Content** says. Turn it on to browse, create and import assets there.

### Platform directives

Mark code that only some platforms should run, and only those platforms' packages carry it, with directive comments:

```ts
// #if WITH_DESKTOP
import { connect } from "./code/desktop";
// #endif

export function startPresence() {
  // #if WITH_DESKTOP && !WITH_LINUX
  connect();
  // #elif WITH_MOBILE
  console.log("Phones and tablets have no presence");
  // #else
  // Web and Linux do nothing.
  // #endif
}
```

- A region starts with `// #if`, may have `// #elif` and `// #else` branches, and ends with `// #endif`. Regions can be nested.
- Conditions combine symbols with `&&`, `||`, `!` and brackets.
- Lines in a branch that does not apply are left out before the code runs, imports included, so a file only one platform imports never reaches the others. The file keeps its line numbers.
- Directives are comments, so the file is still valid TypeScript.

| Symbol | True for |
| --- | --- |
| `WITH_EDITOR` | Play in the editor, and editor code. Never in Preview Build or a package. |
| `WITH_WEB` | Web packages, Preview Build, and Play in a browser. |
| `WITH_DESKTOP` | Windows, macOS and Linux. |
| `WITH_WINDOWS`, `WITH_MACOS`, `WITH_LINUX` | That operating system. |
| `WITH_MOBILE` | Android and iOS. |
| `WITH_ANDROID`, `WITH_IOS` | That operating system. |

Each place your code runs has its own platform:

- **Play** uses the platform of the editor you play in, with `WITH_EDITOR`: the desktop app on Windows, for example, has `WITH_DESKTOP`, `WITH_WINDOWS` and `WITH_EDITOR`.
- **Preview Build** plays the web game.
- **Packaging** uses the platform you package for.
- **Editor code** uses the editor's platform, with `WITH_EDITOR`.

A directive that is malformed or names an unknown symbol stops Play and packaging, naming the file and line.

## Graph types

A [gameplay extension](#gameplay-extensions) can add its own kind of graph: nodes it declares, wired in a graph editor like Haptic's own. Haptic compiles each graph asset to script, and the extension's game code runs it. Declare graph types under `graphTypes` in **Contributions**, and an [asset type](#asset-types) whose assets are graphs of one with `graph`:

```json
{
  "graphTypes": [
    {
      "id": "quest",
      "displayName": "Quest",
      "pinTypes": [{ "id": "item", "displayName": "Item", "color": "#f59e0b" }],
      "nodes": [
        { "id": "start", "displayName": "Start", "entry": true, "color": "#16a34a", "iconKey": "Zap" },
        {
          "id": "give", "displayName": "Give Item", "category": "Items", "description": "Gives the player an item.",
          "keywords": ["reward"], "weight": 7, "call": "give",
          "inputs": [{ "id": "item", "name": "Item", "type": "item" }, { "id": "count", "name": "Count", "type": "int", "default": 1 }],
          "fields": [{ "id": "note", "label": "Note", "type": "text" }],
          "titleField": "note"
        },
        {
          "id": "pick", "displayName": "Pick Item", "category": "Items", "call": "pick", "pure": true,
          "outputs": [{ "id": "item", "name": "Item", "type": "item" }]
        },
        {
          "id": "ask", "displayName": "Ask", "call": "ask", "latent": true, "execOutputs": [],
          "dynamicExecOutputs": { "field": "answers" },
          "fields": [{ "id": "answers", "label": "Answers", "type": "list", "fields": [{ "id": "text", "label": "Text", "type": "text" }], "labelField": "text" }]
        },
        { "id": "done", "displayName": "Done", "call": "done", "execOutputs": [] }
      ]
    }
  ],
  "assetTypes": [{ "id": "quest", "title": "Quest", "graph": "quest" }]
}
```

### Nodes

| Key | Use |
| --- | --- |
| `id`, `displayName` | The node type's ID and the name nodes show. |
| `category`, `keywords`, `weight` | Where **Add Node** lists the node, words its search also finds, and how high it ranks: a whole number from 0 to 9 (default 0). Nodes of weight 7 or more also appear under **Suggested**. `category` defaults to the graph type's name. |
| `description` | The node's title tooltip and its text in **Add Node**. |
| `color`, `iconKey` | The node's title bar: a [node role](#node-roles), so it looks like Haptic's own nodes of that kind, or a color of its own (`#rgb` or `#rrggbb`). And its icon, one of the icons `iconKey` accepts elsewhere. |
| `titleField` | A field whose text is the node's title; while it is empty, the node shows `displayName`. |
| `entry` | Where a run starts. An entry node has no exec input, and needs no `call`. |
| `call` | The game library function the node calls. Required unless the node is an entry. |
| `pure` | A node without exec pins, called where another node reads its outputs. It needs an output. |
| `latent` | Draws the node as one that waits. Every exec node's function is awaited either way. |
| `execOutputs` | The node's exec outputs, `[{ "id", "name" }]`. Without it, the node has one unnamed output, `then`; `[]` ends the run at this node. |
| `dynamicExecOutputs` | `{ "field": "<list field>" }`: one more exec output for each item of that list, named by the item's `labelField` text exactly as written, or `<Field Label> <n>` while that is empty. Names longer than 32 characters are cut short on the node. |
| `inputs`, `outputs` | Data pins: `{ "id", "name", "type", "default"? }`. |
| `fields` | Values set in the **Inspector**, with the [field types](#field-types). |
| `body` | A [node body](#custom-property-editors) shown below the pins, in an area 352 pixels wide, so its text wraps. |

- Graph type, pin type, node and exec output IDs start with a letter and use letters, digits, `_` or `-`. Data pin IDs and `call` are JavaScript names. IDs are unique where they are declared, and no pin may be called `execIn`.
- Each graph type needs an entry node type. The node ID `reroute` is reserved.
- A pin's `type` is one of the built-in [pin types](#pin-types) (not `object`, `enum` or `array`), `asset` (with optional `assetTypes`, written as for `asset` fields) or one of the graph type's `pinTypes`. Inputs of `bool`, `int`, `float` and `string` can have a `default`.
- `pinTypes` add your own pin types: `{ "id", "displayName", "color" }`. Their pins and wires use the color, and wires join only pins of the same type. Their IDs cannot be a built-in type's name or `asset`.
- A node without `call` has no data pins. A pure node has no `latent`, `entry`, `execOutputs` or `dynamicExecOutputs`.
- `dynamicExecOutputs` names a list field of the node with `fields`. Its outputs come after `execOutputs`.
- An Editor Only extension's graph types do not compile, and **Project Extensions** says so.

### Node roles

A role gives a node the title bar of Haptic's own nodes of that kind, in both editor themes. Prefer a role to a color of your own: graphs then read the same everywhere.

| `color` | Looks like |
| --- | --- |
| `event` | An event, such as **Event Begin Play**. Use it for entry and end nodes. |
| `function` | A function call. |
| `pure` | A pure function, such as **Add**. |
| `flow` | Flow control, such as **Branch**. |
| `variable` | A **Get** or **Set** node. |
| `latent` | A node that waits, such as **Delay**. |
| `debug` | A debug node, such as **Print String**. |
| `call-parent` | **Call Parent**. |

Without `color`, the title bar follows the node: `latent` nodes look like `latent`; nodes whose `category` is Flow, Debug or Variables take that role; `pure` nodes look like `pure`; and others like `function`. Any other value is a manifest error.

### Edit a graph

While the extension is enabled, **New Asset** lists the graph's asset type. A new graph holds the first entry node. The graph opens with three windows:

| Window | Shows |
| --- | --- |
| **Graph** | The nodes and wires. |
| **Inspector** | The fields of the selected node under its title, or **No Properties**. With no node or several selected, the asset's own fields. |
| **Compiler Results** | The graph's errors and warnings once it is [compiled](../scripting/index.md#compile-and-play), also shown as badges on their nodes. Selecting a row selects and frames its node; double-clicking it brings the Graph forward. **No Issues** when the graph compiles. |

- The Graph works like Haptic's other graphs: **Add Node**, copy and paste, duplicate, delete, Break Links, **Format** and the node menu, with your [menu](#menus) entries for `graph.node`. The node menu's `context` is `{ asset, graphId: null, node: { id, type } }`.
- **Add Node** leaves out an entry node type once the graph holds one. A pasted second one is an error in **Compiler Results**.
- Every exec output carries one wire; a new wire from it replaces the old one.
- **Add Node** always offers a **Reroute** knot, which carries an exec or a data wire. Double-clicking a wire also adds one.
- Unwired `bool`, `int`, `float` and `string` inputs show a value control in the node, and `asset` inputs an asset picker.
- Dynamic exec outputs follow their list items: moving an item keeps its wire, and removing one removes its wire too.
- Each node drag, each field edit in the **Inspector** and each change in the Graph is one undo step.
- The graph has no comment nodes: none of Haptic's graph editors has them yet.
- While the extension is off, all three windows show **Extension Unavailable** and the asset is left as it is. A node whose type the extension no longer declares shows as **Unknown Node** and keeps its wires and values until you delete it.

### Node functions

Each node's `call` names a function the game entry exports. It receives one object:

| Property | Holds |
| --- | --- |
| `fields` | The node's field values. |
| `inputs` | The data inputs by pin ID: the wired value, else the value set on the node, else the pin's `default`. |
| `context` | What the game passed to `graphs.run`. |
| `node` | `{ id, type }` of this node. |
| `asset` | `{ guid, name }` of the graph asset. |
| `execOutputs` | The IDs of the node's exec outputs, dynamic ones included: `<field id>.<item id>`. |

Everything in it is read-only. An exec node's function may return a promise, which the run waits for. What it returns, or what its promise gives, picks the exec output the run continues from:

| Returns | Continues from |
| --- | --- |
| Nothing, `undefined` or `null` | The first exec output. |
| A string | The exec output with that ID. |
| `{ exec, outputs }` | `exec`, or the first exec output; `outputs` sets the node's data outputs by ID. |

- Returning anything else, or an exec output ID the node does not have, stops the run with an error naming the node.
- A pure node is called, without waiting, in each step that reads it. With one output it returns that output's value; with several, an object of them by output ID.
- Reading an exec node's output before that node has run gives `undefined`.
- A node with no exec outputs ends the run, and `graphs.run` gives what it returned. A run also ends, with `undefined`, at an exec output that has no wire.

```js
import { assets, graphs } from "haptic:extension";

export function give({ inputs }) { inventory.add(inputs.item, inputs.count); }
export function pick() { return "lantern"; }
export function ask({ fields }) { return new Promise((answer) => showAnswers(fields.answers, (id) => answer(`answers.${id}`))); }
export function done() { return "finished"; }

export function startQuest(name) {
  return graphs.run(assets.list("quest").find((asset) => asset.name === name), { context: { player: "Ada" } });
}
```

### Run a graph

| Call | Does |
| --- | --- |
| `graphs.run(asset, { entry, context, signal })` | Runs the graph `asset` (an asset from `assets`, or its ID) from its entry node and resolves to what its last node returned. `entry` picks an entry node type when there are several; the default is the first the graph type declares. `signal` stops the run: once its `aborted` is true, no further node is called and the run resolves to `undefined`. |
| `graphs.has(asset, entry)` | Whether `asset` is a graph with an entry node, or with an entry node of type `entry`. |

- A run that names an unknown asset, an asset that is not a graph, or an entry node the graph does not have, or reaches a `call` the game library does not export, fails with an error that says which.
- Every 10,000 nodes a run pauses until the game's other work has run, so a loop of nodes that do not wait cannot freeze the game.

### Compiler Results

| Message | Means |
| --- | --- |
| This node is not part of the *Graph* graph type. Delete the node, or turn on the extension that declares it. | The extension no longer declares the node. |
| The graph has no entry node, so it cannot run. | Add an entry node. |
| The graph has more than one *Start* node. | Delete all but one. |
| A wire names a node or pin that does not exist. | Delete the wire. |
| A wire joins the *x* pin *A* to the *y* pin *B*, which do not match. | Delete the wire. |
| *Node* reads its own output through other pure nodes. | Remove a wire to break the loop. |
| *Field* is required. | Enter a value in the field marked `required`. |
| No entry node leads here, so this node never runs. Wire it into an entry node's chain, or delete it. | A warning: the node is not connected to an entry. |

Errors stop the graph from compiling. Haptic compiles every graph when you play, Preview Build or package, using the version open tabs show in Play and the saved version otherwise. A graph with an error stops them, naming the asset, the node and the problem. Games get the compiled graphs only, never the graph assets themselves.

## Share extensions

- **Export** offers **Export to File** (a `.hextension` file, saved as in [Saving exported files](index.md#saving-exported-files)) and, for an extension of your own, **Export to Engine Extensions**. Both include every file in the extension's folder, except hidden files and folders, whose names start with a dot (such as `.git` and `.env`), and private key files (such as `id_rsa`, `.pem`, `.key`, `.p12`, `.pfx` and `.mobileprovision`). Keep passwords and keys out of the folder.
- **Import Extension** adds a `.hextension` file. Imported extensions stay disabled until you enable them, and run only in a [trusted project](#trust-project-extensions). Replacing an installed extension asks first. It replaces the code and settings and keeps the assets you added to the content folder; assets with the same name take the imported version, also when they are open, and an asset the new version moved moves with it. **Assets Kept** then lists the assets the imported version does not have, yours and ones it dropped, so you can delete what you no longer need. If an import fails partway, the installed extension is put back as it was, and a Git repository of its own (`.git`) is never touched. Deleting an extension closes its open assets.
- Packages are limited to 64 MiB compressed, 256 MiB expanded and 4,096 files, and each code file to 1 MiB.

Extensions are saved in the project folder, so project backups include them. Assets an extension creates are ordinary project assets.
