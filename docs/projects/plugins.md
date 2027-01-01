# Plugins

A plugin is a self-contained bundle of assets and Classes that you can turn on or off in a project and share between projects.

Plugins contain content only: Classes, scenes, materials, textures and other assets. They add no native code. To add editor tools or a game library written in code, use [Extensions](extensions.md).

## Manage plugins

Open **Project Settings > Plugins**. Each plugin has a row with its name, icon, version and a badge:

- **Engine**: comes with the app. Its content is read-only.
- **Project**: lives in this project and can be edited.
- **Experimental** or **Beta**: the author's maturity flags. Enabling such a plugin asks you to confirm.

| Control | Description |
| --- | --- |
| Enable switch | Turn the plugin on or off for this project. |
| Open | Open the plugin's settings document. |
| Export | Save the plugin as a `.hplugin` file, or add a plugin of your own to Engine Plugins. |
| Delete | Project plugins only. Permanently deletes the plugin from disk and closes its open assets. |
| Show Plugin Content | Show plugin folders in the Content Browser. Hiding them keeps their assets available. |

When you disable a plugin, its assets leave the project: they disappear from the Content Browser, search, Play and exported games. If other assets still use it, Haptic lists them and asks before disabling.

## Create a plugin

1. In **Project Settings > Plugins**, choose **New Plugin**.
2. Enter a **Display Name** and choose **Create**.

Haptic creates the plugin's folder, turns the plugin on in this project and turns on **Show Plugin Content**, so the folder is in the Content Browser. Add assets to the plugin by creating or importing them inside its folder in the Content Browser.

To put existing project assets in a plugin, move them into its folder with **Move…** or by dragging them in the folder tree. Moved assets keep their identity, so everything that uses them still does. Haptic warns before a move that makes the plugin use content it would not carry with it, or that an export preset would leave out. See [Move assets](../editor/content-browser.md#move-assets).

## Plugin settings

Choose **Open** on a plugin to edit its settings in the **Inspector**.

| Setting | Description |
| --- | --- |
| GUID | The plugin's permanent ID. Read-only. |
| Display Name, Version, Author, Category, Description | How the plugin is listed. |
| Icon Key | The icon shown next to its name. **Default** clears it. |
| Experimental, Beta | Maturity flags shown as badges. |
| Enabled by Default | Whether a project has the plugin on until you use its switch there. |
| Editor Utility Objects | Classes from the plugin that run in the editor while it is enabled. See [Editor Scripting](../scripting/editor-scripting.md). |
| Plugin Dependencies | Other plugins this one needs. **Add Dependency** records their current version. A dependency that is not in the project shows its GUID and **Missing Plugin**. |

A plugin that cannot have a plugin it needs stays off, and its row says why: **Missing Dependency** when that plugin is not in the project, **Blocked Dependency** when that plugin is off or is itself kept off this way, and **Dependency Cycle** when plugins need each other. A changed engine or dependency version shows only a warning.

See [Plugin Settings](../assets/plugin-settings.md) for the asset itself.

## Share plugins

- **Export > Export to File** saves a `.hplugin` file. See [Saving exported files](index.md#saving-exported-files). Hidden files and folders, whose names start with a dot (such as `.git` and `.env`), and private key files (such as `id_rsa`, `.pem`, `.key`, `.p12`, `.pfx` and `.mobileprovision`) are left out. Any other file in the plugin's folder is included, so keep passwords and keys elsewhere.
- **Import Plugin** adds a `.hplugin` file to the project. If the same plugin and version is already installed, choose **Keep** or **Replace**. A different version updates the installed plugin. Either way the imported files take the place of everything in the plugin's folder except a Git repository of its own (`.git`). Open assets of the plugin then show the imported version; one with unsaved edits [asks first](../editor/undo-and-saving.md#files-changed-outside-haptic).
- When the plugin's assets contain [Code](../assets/code.md) assets or [Execute Script](../scripting/typescript.md) code, **Import Scripts?** lists them before anything is installed. **Cancel** leaves the project as it was. A plugin whose assets cannot be read, such as one missing a file its assets store their content in, is not installed.
- Plugins that come with Haptic are copied in from **Engine Plugins** without asking. Any other Engine Plugin whose assets contain Code assets or Execute Script asks first when you enable it in a project.
- Creating a project asks once about all such Engine Plugins: **Include Scripts?** lists their assets. **Include** copies them into the new project; **Create Without** creates the project without them, and you can enable them in it later. Including them does not change whether the project is trusted: a project you create from scratch is trusted, while one made from a template is not, so its Execute Script waits until you [trust it](../scripting/typescript.md#trusted-projects).
- **Export > Export to Engine Plugins** adds the plugin to your Engine Plugins on this device. Those that come with Haptic are there already.

## Engine Plugins

**Engine Settings > Engine Plugins** lists the plugins that are copied into every new project. Existing projects keep their own copies.

### When bundled plugins cannot be loaded

If Haptic cannot read the plugins that come with it, **Engine Settings > Engine Plugins** and **Project Settings > Plugins** show **Bundled Plugins Could Not Be Loaded** with the reason, and the **Output Log** says so when a project opens. A project you create meanwhile gets no copies of them. Choose **Retry** to load them again: they then appear in the lists, and in the open project as read-only **Engine** plugins.

| Control | Description |
| --- | --- |
| Enable *Plugin Name* by Default | Whether new projects start with the plugin on. |
| Export | Save the plugin as a `.hplugin` file. |
| Delete | Plugins you added only. Bundled plugins cannot be removed. |

With a project open, turning **Enable *Plugin Name* by Default** on or off asks where the change applies when the open project would change too: **Engine Only** (the default for new projects), **Project Only** (the open project) or **Project & Engine** (both). A plugin the project has no copy of is copied in when you enable it there. Turning a plugin off lists the project's assets that still use its content.

### Engine Content

**Engine Content** holds Haptic's [built-in Fonts](../assets/font.md#built-in-fonts). It is part of every project and always on, so it is not listed in **Project Settings > Plugins** or **Engine Settings > Engine Plugins**, and it is never copied into a project. With **Show Plugin Content** on, its read-only folder appears in the Content Browser. An exported game includes only the built-in assets it uses.

### Starter Content

**Starter Content** is a bundled plugin with a starter Actor Class, **StarterActor**, and no artwork. It is off by default. Turn it on in **Project Settings > Plugins** to use it.

### Editor Primitives

**Editor Primitives** is a bundled plugin of basic shape [Models](../assets/model.md) for blocking out levels. It is off by default. Turn it on in **Project Settings > Plugins**, then drag a shape from **Place Actors > Project** or set it as the **Asset** of a [Mesh](../components/mesh.md) component.

| Model | Shape |
| --- | --- |
| Cube | 100 × 100 × 100. |
| Sphere | Diameter 100. |
| Hemisphere | Diameter 100, the flat side down. |
| Cylinder | Diameter 100, height 100. |
| Cone | Base diameter 100, height 100, point up. |
| Capsule | Diameter 100, height 200. |
| Torus | A ring lying flat, outer diameter 100. |
| Tube | An open pipe: outer diameter 100, inner diameter 50, height 100. |
| Pyramid | Square base 100 × 100, height 100. |
| Wedge | A 100 × 100 × 100 ramp that rises towards the actor's forward direction. |
| Plane | 100 × 100, facing up. |
| SubdividedPlane | 100 × 100, facing up, split into 64 × 64 squares, for surfaces whose Material moves vertices, such as water. **Auto LOD** is off, so distant views keep every vertex. |
| Disc | Diameter 100, facing up. |

- Sizes are in [world units](../start/units.md), so 100 is 1 m. Every shape is centred on its pivot, except the Hemisphere, Plane, SubdividedPlane and Disc, which have their flat side at the pivot. Scale the actor to resize a shape.
- Each Model has one empty material slot, so it draws the grey checker. Set **Material** on the Mesh component to give one actor a Material.
- Each Model has a simple collision shape that fits it. The Torus's and the Tube's fill their hole: set the Mesh to **Use Complex Collision** to pass through it.
