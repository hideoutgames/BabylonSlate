# Where Projects Live

Each platform keeps projects in the app's own storage by default. In the apps, you can also keep a project in any folder you choose.

## Default storage

The line under the Project Browser's title names the default location for your platform, after the number of projects.

| Platform | Location | Notes |
| --- | --- | --- |
| iPad and iPhone | **App Documents** | The app's own folder. It also appears in the Files app as **Haptic** under On My iPad (or On My iPhone), with your projects in its **Projects** folder. |
| Android | **App Documents** | Private to the app. Other apps cannot see it, and Android's cloud backup does not include it. |
| Mac, Windows and Linux | **Projects Folder** | A folder inside the app's data folder. |
| Web | **Browser Storage** | Kept by this browser on this device. Clearing the browser's site data removes it. Haptic asks the browser to keep it when you create or open a project, but the browser decides: if it does not agree, it may clear projects when the device runs low on space, and Safari may after a week without a visit. Do not work in a private window: its projects are deleted when it closes, and Chromium-based browsers can lose their files sooner, after some minutes without use. |

Every project in default storage has a card in the Project Browser and reopens from it without asking for a folder. That includes one you haven't opened on this device yet, such as a project folder you copied into **Projects** in the Files app, and one whose first opening failed. If a listed project's files were deleted outside Haptic, opening it says that its files are missing; Haptic does not make a new empty project in its place. If a project's `project.json` can't be read, opening it says why and leaves the project closed, so another tab or window can open it once it's fixed.

If you delete or move a project's folder while it's open, saving fails and names the missing folder; Haptic doesn't make the folder again. Put the folder back where it was, or close the project.

Haptic's own working data, such as thumbnails and crash recovery, is kept separately from your projects. On iPad and iPhone it does not appear in the Files app, and on iPad, iPhone and Android it is not included in device backups.

::: warning
On Android and the web, nothing else holds a copy of your project. Use **Project Settings > Export > Export Project** regularly to keep a backup. See [Projects](index.md).
:::

## One tab per project

On the web, a project can be open in only one browser tab at a time. If you open it from the Project Browser in a second tab, Haptic stays in the Project Browser and shows **This project is open in another tab. Close it there and try again.** Editing or deleting the project from another tab is refused the same way.

To open the project in the new tab, choose **Ask That Tab to Close It** on the message. The other tab comes forward if the browser allows it and closes the project the same way **Settings > Project Browser** does:

- With nothing unsaved, it closes at once and the project opens in your new tab.
- With unsaved changes, that tab asks you to **Save All**, **Discard** or **Cancel**, and says another tab asked to open the project. Saving or discarding closes it there and opens it here. **Cancel** keeps it open there, and the message says **The other tab kept the project open.**
- If no tab answers within a few seconds, the message says **No tab answered. Close the project in the other tab or window.** This happens when the project is open in another browser profile, or in a tab the browser has paused. If that tab answered but hasn't closed the project after two minutes, the message says so instead.

If you open or create another project, dismiss the message or have a dialog open when the other tab closes the project, it doesn't open by itself: choose its card.

When no tab answered, or the other tab hasn't closed the project after two minutes, the message also offers **Open Here**. It opens the project in your tab without waiting for the other one. If that other tab is still open, it becomes read-only and says **This project was opened in another tab. This tab is read-only.** Its unsaved changes stay on screen but can't be saved, and **Close Project** there closes it without saving anything. Use **Open Here** only when you can't reach the other tab: anything left unsaved there is lost. After **Cancel** in the other tab, **Open Here** isn't offered, because someone chose to keep the project open there.

You can also choose **Settings > Project Browser** in the first tab, or close that tab. Reloading or closing a tab also frees its project, even after a crash, and a project that fails to open or create stays free for other tabs. A tab in the background still counts as open. A new tab never takes over a project another tab has open. Different projects can be open in different tabs.

In the desktop app, a project is open in one window at a time too. Opening it in a second window brings the window that has it open to the front instead, and the second window says **This project is open in another window, which is now in front.**

## Choose your own folder

In the iPad, iPhone, Android and desktop apps you can keep a project anywhere you can pick a folder, such as iCloud Drive, a Git working copy (for example in Working Copy on iPad) or a folder on your computer.

- **New project:** in **New Project**, open **Options** and set **Location** to **Choose Folder**. You pick the folder when you choose **Create**. Pick an empty folder.
- **Existing project:** in the Project Browser, choose **Open** and pick the project's folder (the one containing `project.json`).

The project is edited in place; Haptic does not copy it. It stays in the Project Browser list, and Haptic remembers its access to the folder. The list keeps the 20 projects in folders you chose that you opened most recently; to list an older one again, choose **Open** and pick its folder.

On the web, **Open** offers **Import Folder** and **Import ZIP** instead. Both copy the project into browser storage; the original stays as it was.

## File and folder names

A project moves between the web, desktop and mobile apps, so every app accepts the same file paths:

- A file or folder name can be up to 255 bytes long, and a path inside the project up to 512 bytes, or no app can read it. Most names use one byte per letter; accented letters and emoji use more. What the editor creates stays within the stricter limits for Windows below.
- A backslash (`\`) can't be part of a name.
- Folders list their contents in the same order everywhere.
- Two names that differ only by case, such as `Hero` and `hero`, are one file on macOS and Windows. A template or ZIP that holds such a pair is refused, naming both, and nothing is written; rename one of them and try again. In the editor, a new or renamed folder that differs from another only by case is refused, and an asset's file never takes such a name.

### Names that work on Windows

The editor refuses, on every computer and device, to create, rename, move, duplicate or import a file or folder that Windows could not hold, so a project made anywhere opens on Windows too. **Rename**, **Rename Folder** and **New Asset** show why under the name, and nothing is written:

- A name that differs from another in the same folder only by letter case: "A folder named "Textures" already exists here. Names that differ only by letter case cannot share a folder."
- A name with a character Windows does not allow (`< > : " / \ | ? *` or a control character), a device name Windows reserves (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`, `LPT1` to `LPT9`, with or without an extension), or a name ending in a period or a space. The names you type become safe file names, so you meet these only in files added outside the editor.
- A name longer than 255 characters.
- A path inside the project longer than 160 characters, such as `assets/Characters/Heroes/…/Hero.class.hasset`. Windows paths are limited to 260 characters in all, and the 100 left over are for where the project folder itself is, such as `C:\Users\you\Documents\Haptic Projects\My Game\`. Choose a shorter name, or a folder nearer the top of the project.

A project that already holds such files, made on another computer or changed outside the editor, still opens, and nothing is renamed. **Compiler Results** lists each one under **Project Files** as a warning (see [Diagnostics](../scripting/diagnostics.md#project-files)), including files that arrive later from outside the editor; rename them to clear the warning.
- Assets you create, rename, duplicate or import get a safe file name made from the name you type, which is kept separately and shown in the editor: `Player Sprite` is the file `Player_Sprite`, `Café` is `Cafe`, `日本 Level` is `日本_Level`. Folders are named the same way. A new project's folder keeps the project's name as you type it, without what Windows can't hold: `Who?` is the folder `Who`, and `CON` is `CON_`. The project still shows the name you typed. See [Asset names](../editor/content-browser.md#asset-names).

## Reconnect a folder

If the folder moves, or the system withdraws access, the Project Browser shows **Reconnect Project**.

1. Choose **Reconnect**.
2. Pick the same project's folder.

Haptic checks that the folder holds the same project before it reconnects. Picking a different or empty folder keeps the old connection so you can try again.

## If the project folder goes missing

If the open project's folder disappears while you work (moved or deleted by another app, its drive unplugged, or access to it withdrawn), Haptic notices when a save fails or when you come back to its window, and the desktop app often as soon as it happens. It shows a bar under the main toolbar: **The project folder "My Game" cannot be found. Auto-Save is paused.**

- Your open documents and unsaved changes stay in the editor, and you can keep editing.
- **Auto-Save** waits, and **Save All** writes nothing until the folder is back. Nothing is written anywhere else.
- Put the folder back where it was, then choose **Try Again**.
- If you moved or renamed the folder, **Choose Folder…** lets you pick its new location, on desktop and, for a folder you chose yourself, on iPad, iPhone and Android. Haptic takes it only if it holds this project; a different project, or a folder with no project, is refused with why, and the bar stays. Your open documents and unsaved changes stay as they are, and the Project Browser lists the project at its new location. In the browser, projects live in the browser's own storage, so only **Try Again** is offered.

Once the folder is back, the bar goes, Auto-Save resumes and your waiting changes are saved.

## Unused storage

Large asset data, such as Texture pixels and Model meshes, is stored in its own files beside the assets. When you change or delete an asset, data no asset uses any more stays behind until Haptic cleans it up:

- On iPad, iPhone, Android and the web, Haptic cleans it up on its own shortly after a project opens.
- On desktop, and for a folder you chose yourself, choose **Project Settings > General > Clean Unused Project Storage**. Close the project in other windows and apps first. You can keep working and saving while it runs, and it says what it removed.

Haptic removes nothing that any asset uses, nothing changed in the last minute, and nothing while an asset can't be read. With Source Control on, or in a Git folder, Git keeps this data: use **Remove Unused Files** in the Source Control tab instead ([Source Control](source-control.md#remove-unused-files)).

## Remove or delete a project

From a project card's **Project Actions** menu:

| Project | Item | Result |
| --- | --- | --- |
| In default storage | **Delete** | Permanently deletes the project and its files. You confirm first. |
| In a folder you chose | **Remove From List** | Removes the card. Haptic never deletes a folder you chose; its files stay where they are. |

Deleting can't be undone: the project does not go to the Trash or Recently Deleted. Export the project first if you might want it back.

On iPad, iPhone and desktop you can also delete a project's folder yourself in the Files app or your file manager. Its card leaves the project list when you return to Haptic. A project in a folder you chose yourself keeps its card, because Haptic can't check that folder until you open it.

### Delete several projects

1. Choose **Select** beside **Sort** and **View**, or **Select Project** in a card's **Project Actions** menu.
2. Tap each project to delete, or choose **Select All**.
3. Choose **Delete**.
4. Check the list, type **delete my projects** and choose **Delete**.

The dialog lists every project it deletes. Selected projects in a folder you chose are listed under **Can't Be Deleted** and stay as they are; use **Remove From List** on their cards instead.

## Game saves

Saves made while you play in the editor are stored by the app, separately from the project folder. They are not included in project backups. See [Save Games](../scripting/save-games.md).
