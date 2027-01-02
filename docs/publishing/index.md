# Publishing

**Packaging** builds your project as a game: a web game in a ZIP, ready for itch.io or any static web host, a desktop game for Windows (ZIP), Linux (Debian package or ZIP) or macOS (a signed app in a ZIP), an Android game (APK or App Bundle), or an iOS game (an IPA for the App Store or your own devices).

## Before you package

1. Set **Project Settings > Game > Startup Scene**. The exported game always starts there, whatever **Start in Open Scene** says.
2. Bake each NavMesh your scenes use, except those of Type **Dynamic**, which the game builds itself. Packaging does not bake navigation.
3. Try a [Preview Build](preview-build.md) to check the packaged game.

## Package the game

1. In the toolbar, choose **Settings > Packaging** (<kbd>Mod</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>).
2. In the platform list, select a platform under **Available**. Platforms under **Unavailable** can't be packaged with this copy of Haptic.
3. Check the summary: the output file, **Startup Scene**, **Scalability From** and **Overall Quality** (the [quality the game starts with](#quality-in-the-packaged-game) and whether it comes from this device or the project), **Bundle Debugger** and **Always Package Folders**. If no Startup Scene is set, choose **Game Settings** to set one; **Package** stays unavailable until you do.
4. Choose **Package**. If anything is unsaved, Haptic lists it and asks you to save, because Packaging uses the saved project. Choose **Save & Package**, which saves everything first, or **Cancel**, which packages nothing. While nothing can be saved, such as during a Simulation, the window says why instead of asking. With **Auto Increment Build Number** on, the new number is an unsaved change after each package, so the next one asks.
5. Save the file when Haptic asks (see [Saving exported files](../projects/index.md#saving-exported-files)); in a browser, a message such as **Game package downloaded. Check your downloads.** appears. The file is named after the project (after **App Identity > Display Name** for macOS, Android and iOS, when it is set), with underscores for spaces, and packages end in `-Web`, `-Windows`, `-Linux`, `-macOS`, `-Android` or `-iOS`.

The web ZIP has `index.html` at its root. Upload it to itch.io as an HTML game, or unzip it and serve the folder from any static web host over HTTPS; [Hosting web games](web-hosting.md) covers the headers and settings a host needs. The page's title is the **Display Name** from **App Identity**, or the project name when it is empty. For desktop ZIPs, see [Desktop games](#desktop-games).

If packaging fails, the reason appears in the **Packaging** window. A part of the player that does not download fails the packaging and is named there, so check your connection and package again. An error that would leave the game unable to be built or to start stops packaging and a [Preview Build](preview-build.md), and the message names the asset. These errors do:

- A graph that cannot be turned into code, or a [Code](../scripting/code.md) asset with an error in its source.
- A Save Game node that names a field the default Save Game no longer has.
- An error in a Scene, Scene Layer or Timeline Clip the game includes, or in a [Behaviour Tree](../assets/behaviour-tree.md) it includes, such as a node that has no children. Play lists these as **Content Errors**.
- A Project Setting that names an asset that no longer exists, or an asset the game requires that is missing or cannot be read.
- A Texture that an [Area Rect Light](../components/area-rect-light.md) emits and whose emission is not prepared. Open the Texture and choose **Prepare Emission**.
- An [App Icon](#app-icon) Texture that no longer exists. This one stops packaging only, because a Preview Build does not use the icon.

Packaging finishes and saves even when the export has warnings, such as a Model whose complex collision can't be built or a file count above **File Count Warn**. The **Packaging** window then lists them under **N Packaging Warnings**, and each one also goes to the **Output Log**.

A graph's other compile errors are warnings here, though they stop Play. They are the errors Play's **Compile Errors** dialog lists, such as a wire between two pins whose types do not fit, in a Class, a Scene's or Scene Layer's script or an Animation Graph the game includes. Packaging and a Preview Build make the game with them, as **Play Anyway** plays with them, and list each one first among the warnings with its asset and node: `Class "Hero" has a compile error at "Branch":`, then the message **Compiler Results** shows. A line of a [Code](../assets/code.md) asset that always fails when it runs is listed the same way, though Play only warns about it: a call of a function its Function Library does not have, `instanceof` with a class value, and a reference to an asset or input that does not exist or an input of the wrong kind. A graph the game leaves out is not listed. Fix them before you ship: [Diagnostics](../scripting/diagnostics.md) says what each one means.

A Material that does not compile is a warning too, naming the Material and the node at fault. The package still runs: objects that use the Material draw a [pink and black checkerboard](../graphics/materials.md#materials-that-do-not-compile). Packaging does not compile shaders itself: it knows of an error that already appeared since you opened Haptic, in a preview, the viewport or Play, so run each Scene in Play before you package.

## Quality in the packaged game

The **Overall Quality** in the **Packaging** window is the quality players start with on every device: a game packaged at **High** opens at High on a phone too. It comes from this device's [Scalability](../editor/settings.md#scalability) and the groups the project sets itself ([Packaged Scalability](#packaged-scalability)). **Scalability From** says **This Device** or **Project Override**; when the project sets only some groups, **Follows This Device** lists the others.

- A device starts at **Medium**, so a game is packaged at Medium unless you change it in **Engine Settings > Scalability**.
- A computer whose **Overall Quality** already shows High packages at High until you set it to **Medium** there.
- When the game's **Resolution Scale** is below what its **Resolution Quality** level sets by itself, the **Packaging** window warns with both values, such as **Resolution Scale Is 40%** where Medium sets 85%, since the world then looks softer than that level should. A level's own scale gives no warning: Low is 75%, Medium 85%, and High and Ultra 100%. **Custom** counts as the level it was changed from. A project whose **Upscaling** is **Pixelated** always draws at full resolution and gets no warning. Neither does a project whose own [Pixel Art](../graphics/pixel-art.md) setting is on, where **Resolution Scale** only limits **Pixel Art Samples**.
- For a game that also runs on phones, package at Medium or lower, or lower the quality on slower devices [from a script](../graphics/index.md#change-quality-from-scripts). Phones and tablets still limit textures and very large shadow maps: see [Scalability](../graphics/index.md#scalability).

### Packaged Scalability

By default a package takes the Scalability of the device that packages it, so the same project packaged on two devices can start at different quality. To fix it for the project, open **Project Settings > Export > Packaged Scalability**, which shows the same settings as **Engine Settings > Scalability**.

- A greyed group follows the device that packages. Pick a level for it, or change any of its values, and the whole group becomes the project's: a group's values belong together, so its other values are kept with it.
- **Overall Quality** sets every group at once. To package alike on every device, choose a level there, also when it is the one already shown.
- **Packages Start With** says the quality packages start at, and which groups still follow this device, such as **Follows this device: Water, Lighting**.
- **Reset** on any setting of a group lets that group follow the packaging device again; **Reset** on **Overall Quality** does it for every group.
- It is saved with the project, so it reaches your teammates through source control.
- A group set to a level follows that level as later Haptic versions tune it. A **Custom** group keeps the values you changed, and its other values follow its level.
- It applies to every platform and to [Preview Build](preview-build.md). The editor and **Play** keep using this device's Scalability.

## App icon

Set **Project Settings > Export > App Identity > App Icon** to a Texture, and every package uses it as its icon. Without one, each platform keeps its default icon.

Any image size works. Haptic uses the image's centre square, cutting equal parts from the longer sides of a non-square image, and scales it to each size a platform needs. Use 1024 × 1024 pixels or larger so the biggest icons stay sharp; a smaller image is scaled up, and the App Icon row says so, as it does when it crops. Packaging uses the image the Texture was imported from, not its compressed copy, so the Texture's settings don't affect the icon. The App Icon row shows an error only when the Texture is missing.

**Icon Preview**, under the App Icon row, shows the icon as each platform presents it: iOS in its rounded square over black, Android filling the launcher's circle, desktop as it is, and the web as a browser-tab icon beside the Display Name. The **Packaging** window shows the icon in the selected platform's shape, and its summary names the App Icon Texture.

| Package | Where the icon appears |
| --- | --- |
| Web | The browser tab (`icon.png` beside `index.html`) |
| Windows | The `.exe` in File Explorer and on shortcuts, the game window and the taskbar |
| Linux | The app menu and the dock (Debian package); the game window |
| macOS | The app in Finder, the Dock and the app switcher |
| Android | The launcher and the app list, in the shape the device uses for every app |
| iOS | The Home Screen, the App Library and Settings. iOS shows icons without transparency, so transparent areas turn black. |

Whether or not there is an App Icon, the Windows `.exe` shows the game's name and version in its file details and in Task Manager, not Electron's, so packaging for Windows rewrites and recompresses it. Windows and Linux packages are written in the background, so the editor stays responsive while they are made.

## Desktop games

Windows and Linux games are the same web game in a desktop player built on Electron, so they look and play as they do in Play. A ZIP holds one folder named after the project:

| Platform | Start the game with | Notes |
| --- | --- | --- |
| Windows (64-bit) | `<Project Name>.exe` | Unsigned, so Windows SmartScreen may warn on first launch: choose **More info**, then **Run anyway**. |
| Linux (64-bit) | the lowercase command, such as `space-game` | Unzip with a tool that keeps file permissions, such as `unzip`. Prefer the Debian package for Ubuntu. |

- Keep the whole folder together; the game reads its files from the `resources` folder beside the program.
- The game's saves are stored per project in your user data folder under `Haptic Games`, so renaming the project keeps them.
- The game window cannot open other pages. Links it opens go to the system browser.
- [Quit Game](../scripting/class/quit-game.md) closes the game window, which quits the game.
- Desktop games can connect to HTTPS and secure WebSocket (`wss`) servers, for example from **Execute Script**, but not over plain HTTP or WS. They cannot load scripts, pages, images, sounds or fonts from the network: those come only from the game's own files.
- The folder includes the licences of Electron and Chromium (`LICENSE`, `LICENSES.chromium.html`) beside `legal/THIRD-PARTY-NOTICES.txt` in `resources/game`. Keep them when you share the game.
### Linux formats

For Linux, choose the **Format** in the Packaging summary:

| Format | Use it for | How players install it |
| --- | --- | --- |
| Debian Package (default) | Debian, Ubuntu and their derivatives | `sudo apt install ./Space_Game-Linux.deb`, or open it in the software installer. The game appears in the app menu and as a command named after its App ID in lowercase, such as `com.studio.spacegame`. |
| ZIP | Other distributions | Unzip and run the command in the folder. |

The Debian package is named after the **App ID**, so two games with the same name install side by side; keep the App ID once players have installed the game. `apt` installs the libraries the game's desktop player needs, including the newer library names Ubuntu 24.04 and Debian 13 use. The package's maintainer field names the game with a placeholder address ending in `.invalid`, because Haptic has no publisher contact setting.

The game's browser engine sandboxes itself with Linux user namespaces; its sandbox helper is never installed with administrator rights. Ubuntu 23.10 and later allow user namespaces only to programs their AppArmor rules permit, so the Debian package installs an AppArmor profile for the game when it is installed there. Debian and other systems allow them by default.

The game stops at start with a sandbox message when the system refuses it user namespaces:

- From the ZIP on Ubuntu 23.10 or later, which has no AppArmor profile. Install the Debian package instead.
- On a system where an administrator turned user namespaces off (for example `kernel.unprivileged_userns_clone=0`). Ask them to turn them back on.

Which platforms you can package depends on where you run Haptic:

| Haptic | Can package |
| --- | --- |
| Browser, iPad, iPhone and Android | Web, Windows, Linux |
| Windows and Linux desktop apps | Web, Windows, Linux, Android |
| macOS desktop app | Web, Windows, Linux, macOS, Android, iOS |

## macOS games

The Haptic desktop app on a Mac packages macOS games for Apple Silicon Macs, as the app in a ZIP. It signs them with Apple's tools on your Mac, so macOS games cannot be packaged in the browser, on iPad or on other computers.

| Signing | Who can open the game | What you need |
| --- | --- | --- |
| Ad-hoc (default) | Your Macs, and others after **System Settings > Privacy & Security > Open Anyway** | Nothing |
| Developer ID | Every Mac, after it is notarized | An Apple Developer Program membership |

To sign and notarize with your Developer ID:

1. Install your **Developer ID Application** certificate on the Mac, for example in Xcode under **Settings > Accounts > Manage Certificates**.
2. Store your notarization credentials in the keychain once, in Terminal: `xcrun notarytool store-credentials haptic-notary --apple-id you@example.com --team-id TEAMID` (it asks for an app-specific password, which you make at appleid.apple.com). Haptic never sees them.
3. In **Engine Settings > Packaging**, choose the **Signing Identity** and enter the **Notarization Profile** name, here `haptic-notary`.

Packaging then signs the app, sends it to Apple and attaches the notarization ticket, which can take several minutes. Without a profile, the app is signed but not notarized, and other Macs block it until a player allows it.

[Quit Game](../scripting/class/quit-game.md) closes the game window and quits the app, as on Windows and Linux.

The app's ID, name, version and build number come from **Project Settings > Export > App Identity**. Until you set an App ID, the app uses a placeholder such as `com.example.spacegame` and Packaging reminds you.

## Android games

The Haptic desktop apps package Android games for phones and tablets running Android 7 or later. The game runs in the device's own web view, full screen, and plays as it does on the web. Haptic builds it with Android's build tools on your computer, so Android games cannot be packaged in the browser or on mobile.

You need a JDK (Java 17 or later) and the Android SDK. Installing [Android Studio](https://developer.android.com/studio) gives you both, and Haptic finds them there, or through `JAVA_HOME` and `ANDROID_HOME`. To use others, choose them in **Engine Settings > Packaging** under **Android**. The Packaging window's **Build Tools** row shows what it found.

Choose the **Format** in the Packaging summary:

| Format | Use it for |
| --- | --- |
| APK (default) | Installing on a device yourself, and stores that take APKs, such as itch.io |
| App Bundle | Uploading to Google Play |

The first package downloads Gradle and the Android libraries it needs, which can take several minutes; later packages are faster.

[Quit Game](../scripting/class/quit-game.md) closes the game, as when the player leaves it. The Back button reaches the game as <kbd>Escape</kbd>.

### Signing

Android installs only signed apps. Without a keystore, Haptic signs with Android's debug key: the game installs on your devices, but Google Play refuses it, and a game signed with another key cannot replace it. To publish, sign with your own key:

1. Make a keystore once, in Android Studio (**Build > Generate Signed App Bundle or APK**) or in a terminal: `keytool -genkeypair -keystore my-game.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000`. Keep it and its passwords safe; you sign every update with the same key.
2. In **Engine Settings > Packaging > Android**, choose the **Keystore**, enter the **Key Alias** and the **Keystore Password**, and the **Key Password** if the key has its own.

The passwords stay in this computer's secret store, encrypted by the operating system. On a computer without secure password storage, such as Linux without a keyring, Haptic keeps them only until it quits and says so under the passwords. For Google Play, this key is your upload key: Play signs the app players download.

The app's ID, name, version and build number come from **Project Settings > Export > App Identity**. Android calls the build number the version code: raise it for every upload, and keep it at most 2,100,000,000.

In the game, the device's Back button acts as <kbd>Esc</kbd>.

Like desktop games, Android and iOS games can connect to any HTTPS and secure WebSocket (`wss`) server, but load scripts, pages and other files only from the game itself. A link the player follows opens in the browser; the game itself never navigates away. Both keep the game's saves in the app's own web storage on the device. Android backup is off for the game: Android does not copy its saves to the cloud, though moving to a new device with Android's transfer still brings them.

## iOS games

The Haptic desktop app on a Mac packages iOS games for iPhone and iPad running iOS 26 or later. The game runs in the system's web view, full screen, and plays as it does on the web. Deleting the app deletes its saves. Haptic writes an Xcode project and builds it with Xcode on your Mac, so iOS games cannot be packaged anywhere else.

You need:

- Xcode 26 or later, opened once to finish installing, with the iOS platform (**Xcode > Settings > Components**).
- An Apple Developer Program membership, with your Apple account signed in to Xcode under **Xcode > Settings > Accounts**.
- Your team's **Team ID**, from the Membership page on the Apple Developer website, entered in **Engine Settings > Packaging** under **iOS**.

Xcode signs the game for your team and makes or renews its provisioning profile itself; Haptic never sees your Apple account. Choose the **Format** in the Packaging summary:

| Format | Use it for |
| --- | --- |
| App Store (default) | Uploading to TestFlight and the App Store with Apple's **Transporter** app. Needs an [app icon](#app-icon). |
| Development | Installing on the devices registered to your team, for example from Xcode's **Window > Devices and Simulators** |

The app's ID, name, version and build number come from **Project Settings > Export > App Identity**. iOS needs the version as up to three numbers, such as `1.2.3`, and the Display Name cannot contain `$(` or `${`, which Xcode would read as one of its settings. Raise the build number for every upload. Packaging can take several minutes.

iOS apps do not quit themselves: [Quit Game](../scripting/class/quit-game.md) stops the game and the app stays open until the player leaves it. Give the game its own end or title screen instead.

The game declares that it uses no encryption beyond the standard HTTPS the system provides, so TestFlight and App Store uploads skip the export compliance question. If your game's scripts add their own encryption, check Apple's export compliance rules before you upload.

## Packaging settings

These settings are in **Project Settings > Export**, under **Game Packaging**, **App Identity** and **Always Package Folders**. **Export Settings** in the **Packaging** window opens them.

| Setting | Description |
| --- | --- |
| Bundle Debugger | Includes debugging tools and Development Only nodes. Off by default. |
| File Count Warn | Warning threshold for the number of files in the export. Default 800. Packaging and Preview Build report a warning above it. |
| File Count Fail | File count above which the export fails. Default 1000. |
| App ID | Identifies a native app to the operating system and app stores, such as `com.studio.game`: two or more parts of letters and digits, each starting with a letter. Keep it once you publish. |
| Display Name | The name players see: under the app's icon, in the browser tab, on a desktop game's window and in the Linux app menu. The project name when empty. Windows, Linux and web files are still named after the project. |
| Project Version | The version players see, such as `1.2.3`. iOS needs up to three numbers. Graphs read it with **Get Project Version**. |
| App Icon | The Texture every package uses as its icon. See [App icon](#app-icon). |
| Build Number | Raise it for every upload to an app store. Locked while **Auto Increment Build Number** is on. Graphs read it with **Get Build Number**. |
| Auto Increment Build Number | Adds 1 to the Build Number after every package you keep, on any platform, so each package gets the next number. A cancelled save or a failed package keeps it. Off by default. The change is a project setting: it is saved with the project. |
| Always Package Folders | Folders whose assets always ship, even when nothing references them. Subfolders are included. |

**Export Project**, under **Project Backup** on the same page, makes an editable backup of the project instead. See [Projects](../projects/index.md).

## What the game contains

Export includes only what the game can reach:

- the Startup Scene and everything it references, following references from asset to asset;
- the Game Instance class and every subsystem class;
- Input assets and your console command classes;
- everything in **Always Package Folders**;
- every asset an Asset Registry node asks for with a folder or path typed on the node, such as **Get Assets by Path** with **Folder** set to `assets/Loot`.

Every export also includes `legal/THIRD-PARTY-NOTICES.txt`, the licences of the open-source software the game runs on. Keep it when you upload or repackage the game.

Editor-only assets, such as Editor Utility Objects, Plugin Settings and Skybox Creator, never ship. Neither does the Model you preview a Material, Animation Graph, Blend Space or Skeleton on, unless the game uses it too, nor content from disabled plugins.

When the game needs something from a disabled plugin, packaging says so instead of leaving it out quietly. A Project Setting, such as **Game Instance** or **Audio Mixer**, or an asset or Class that something loads with it, stops the export with an error that names the content and its plugin. Any other reference, such as a variable set to **Soft (Load on Demand)**, is a warning.

A Project Setting that names an asset the project no longer has stops the export too, as it stops Play. A missing **Default Font** does so only when some text could draw with it.

A Class that a script names only by text is not packaged, for example in an [Execute Script](../scripting/class/execute-script.md) node: nothing tells Haptic that the game needs it. Spawning or loading it fails with **Class … is missing from the asset catalog**, in Play as in the exported game. To make it part of the game, refer to it: pick it on a **Class** pin or as the default of a Class variable of the Class that uses it, name it as a [value in Code](../scripting/code.md#classes-as-values), or put its folder in **Always Package Folders**.

Asset Registry nodes ([Find Assets](../scripting/class/find-assets.md), **Get Assets by Path**, **Get Assets by Type**, **Get Assets by Class**, **Get Asset by Path**, **Folder Has Assets** and **Get Sub Folders**) list packaged assets only, in Play as in the exported game. A folder, path, type or Class typed on the node packages what it matches, with what those assets use. A query with an empty folder searches every folder, so a by-type or by-Class query with no folder packages every matching asset in the project, and an unfiltered one packages the whole project.

::: tip
A folder or path built while the game runs, for example joined from strings or read from a variable, is not packaged. Add its folder to **Always Package Folders**. In Play, a query that misses project assets for this reason logs a warning naming the folder, once per folder. Play also warns once when such a folder does not exist in the project or holds no assets.
:::

## Release and debugger builds

| | Release (Bundle Debugger off) | Bundle Debugger on |
| --- | --- | --- |
| Development Only nodes, such as Print and Draw Debug | Left out | Kept |
| Debug-only [console commands](../debugging/console.md) | Unavailable | Available |
| Line Trace debug lines | Never drawn | Drawn when **Draw Debug** is on |
| Stats display | None | Available |
| Infinite Loop Detection | Follows Project Settings, but checks only [loops that may have lost their wait](../debugging/index.md#runaway-loops) | Follows Project Settings |
| Log nodes, warnings and errors in the browser's console | None | Written |

Your own console commands work in both.

## When the game loses its graphics while it starts

A phone or tablet that runs short of memory can take the graphics away from a game for a moment, and so can a computer whose graphics driver fails. If that happens while the Startup Scene loads, the packaged game restarts by itself, once: the player sees it start loading again. If it happens a second time, or while a later scene loads, the game [stops with an error](#when-the-game-stops-with-an-error). A [Preview Build](preview-build.md) restarts once in the same way, and its **Preview Session Report** then warns that the graphics were lost and the game started again. Play in the editor never restarts.

The restart begins the whole game again, so check what your game does before its first scene has loaded:

- [Event On Init](../scripting/class/event-on-init.md) runs again in the Game Instance and the subsystems. What it does outside the game, such as Open URL, happens twice.
- No save is lost or counted twice: **Save Game** fails until the Startup Scene has loaded, restart or not.
- A loading screen and any sound begin again. In a browser, sound may wait for another click or key press.
- A Discord presence stays as it was until the game sets it again.

## When the game stops with an error

If a packaged game cannot start, its game code stops for good, or a scene it has downloaded cannot be shown, it shows **The game stopped because of an error.** with the first line of the error under it, on every platform. Ask players to tap **Copy Error Details** and send you what it copies. The button reads **Copied** once the report is on the clipboard. Where the device refuses the clipboard, it reads **Copy Failed** and shows the report on screen to select and copy by hand.

When a file of a scene the game changes to later cannot be downloaded, the game does not stop and shows no message: it goes on in the scene it was in. With **Bundle Debugger** on, the browser's console says which file is missing. [Get Scene Loading Progress](../scripting/class/get-scene-loading-progress.md) says how a script can tell.

An error in one of your scripts does not stop a running game, in **Play**, a Preview Build or a packaged game. Only a script caught in an infinite loop ends it, in a [build that detects them](#release-and-debugger-builds).

The report is plain text. It holds:

- the game's name, version and build number, and the platform it was packaged for;
- the engine version;
- what failed: starting the game, loading a scene (with the scene's name and project path, and the loading step), the game worker, or a game script that ran into an infinite loop;
- whether the game had [restarted](#when-the-game-loses-its-graphics-while-it-starts) before that;
- the full error message and its stack trace, with any underlying causes, and the last error the game code reported;
- the browser or system the game ran on, whether it was cross-origin isolated, the graphics card name when the game got as far as creating its graphics, and the time.

The screen and the report name your assets by type, name and project path, and actors by name, instead of showing their ids. When a file of the game is missing or damaged, for example a data file left out of an upload, the error says which one, for example `Scene "Main" (assets/Main.hasset) could not be downloaded: where the game is hosted, its data file assets/data-1-4f0c2a9be317.bin was not handed out (HTTP 404).` An id stays where the export has no name for it, such as an asset that is not part of the export.

It never includes your project's files. Each part is cut off after 4000 characters. The stack trace names places in the packaged game's code, which is minified, so it points at the failing step rather than at your source.

## In this section

- [Preview Build](preview-build.md): test the packaged game inside the editor before you publish.
- [Hosting web games](web-hosting.md): serve the web package from your own host, with the headers it needs.

## Related

- [Settings](../editor/settings.md)
- [Undo and Saving](../editor/undo-and-saving.md)
