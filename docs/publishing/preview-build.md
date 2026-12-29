# Preview Build

Preview Build packages your game the way **Packaging** does and runs it inside the editor, so you can test the real build before you publish.

## Turn it on

1. Open the **Debug** menu next to **Play**.
2. Under **Play Mode**, choose **Preview Build**. You cannot change it while a game is running or preparing.
3. The **Play** button now reads **Preview** (**Build** on phones). Tap it to start.

Choose **Play** under **Play Mode** to return to normal Play.

## What happens when you start

1. If anything is unsaved, Haptic asks you to save, because Preview Build uses the saved project. Choose **Save & Preview** or **Cancel**.
2. The **Preparing Preview** dialog steps through **Saving**, **Collecting Assets**, **Compiling**, **Writing Pack** and **Launching**. You can cancel until the game launches.
3. The packaged game opens over the editor.

If packaging fails, **Preview Build Failed** names the step and the reason, with **Retry** and **Close**. Warnings, such as a high file count, go to the **Output Log**, each on a line that starts with **Preview Build warning**.

Most compile errors of a graph do not stop a Preview Build, though they stop Play with **Compile Errors**: the game starts at once, with the errors as they are, and each one is among those warnings. [Publishing](index.md#package-the-game) says which errors stop it.

The game starts from the open scene while **Start in Open Scene** is on, and from the **Startup Scene** otherwise. Without a usable scene, Haptic asks you to set a Startup Scene.

## While it runs

A small toolbar over the game has these buttons. Hover or long-press one to see its name.

| Control | Use |
| --- | --- |
| **Stats** | The frame rate and frame time. See [Stats](../debugging/index.md#stats). |
| **Debug Tools** | Opens the [console](../debugging/console.md), which runs debug-only commands too, and the [Profiler](../debugging/profiler.md). |
| **Stop** | Ends the preview, with the game's [Event On End](../scripting/class/event-on-end.md) and what it saves there, as Stop in **Play** does, and returns to the editor, which loads its open Scenes again. <kbd>Esc</kbd> does not stop a preview: like a packaged game, the preview gives it to the game. |

There is no Pause or Step button and no Inspector. Use the `pause`, `resume` and `step` commands in the console instead.

If the game stops with an error while it runs, the preview shows the same error screen and **Copy Error Details** button as a packaged game ([When the game stops with an error](index.md#when-the-game-stops-with-an-error)).

When you stop a preview that reported errors or warnings, the **Preview Session Report** lists them and opens the asset behind each one. See [After Play](../debugging/index.md).

## How it differs from Play and Packaging

| | Play | Preview Build | Packaging |
| --- | --- | --- | --- |
| Uses unsaved edits | Optional | No | No |
| Starts from | Open scene or Startup Scene | Open scene or Startup Scene | Startup Scene |
| Development Only nodes | Kept | Kept | Only with **Bundle Debugger** |
| Debug-only console commands | Yes | Yes | Only with **Bundle Debugger** |

Preview Build starts at the quality a package made on this device would: this device's Scalability, except the groups the project sets in its [Packaged Scalability](index.md#packaged-scalability).

Preview Build packs textures uncompressed, while Packaging uses compressed textures where they exist. Texture memory and loading times can therefore differ from the exported game. Fine patterns in a color Texture can also look darker at a distance than in the exported game, because only a compressed Texture averages its smaller versions in light ([Colors and masks](../assets/texture.md#colors-and-masks)).

## Kept apart from the editor

The game runs in a frame that cannot leave the preview, open dialogs or submit forms, and its saves are kept with the other preview saves. In the desktop app the game also runs at its own address, apart from the editor: it cannot reach the editor, your projects or the app's settings, and cannot open windows or links. As in an exported desktop game, it can connect to HTTPS and secure WebSocket servers but cannot load scripts or pages from the network.

On the web, iPad, iPhone and Android the game shares the editor's address, so it does not have this separation: its scripts could reach the editor and your projects.

## Related

- [Publishing](index.md)
- [Debugging](../debugging/index.md)
