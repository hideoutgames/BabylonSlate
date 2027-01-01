# Projects

A Haptic project is an ordinary folder that holds your game's settings and assets. You can back it up as a single ZIP, move it between devices, and share it with a team through Git.

## The project folder

| Item | Contains |
| --- | --- |
| `project.json` | The project's name and Project Settings. |
| `assets/` | Every asset, one `.hasset` file each, in the same folders the Content Browser shows. |
| `assets/.blobs/` | The large binary data assets hold, such as imported images, sounds and model data, stored once per content and named by it. Haptic writes and removes these files itself; do not edit them. |
| `plugins/` | The project's [plugins](plugins.md). |
| `extensions/` | The project's [extensions](extensions.md). |
| `layout.json` | Your editor layout: open tabs, window arrangement and where each viewport's camera was. Written when you create the project and updated as you save, and a few seconds after you open, close or move a tab, arrange a document's windows or move a viewport's camera. It belongs to you alone: when Haptic creates a repository for the project ([Source Control](source-control.md)), the `.gitignore` it writes leaves `layout.json` out of commits. |
| `haptic.d.ts` | Types for code editors such as VS Code, written each time the project opens and when its Code assets change. Do not edit it. See [Edit in an external editor](../scripting/code.md#edit-in-an-external-editor). |
| `tsconfig.json` | Settings for code editors, written when the project opens only if the folder has none, so your own is never changed. |
| `cover.png`, `cover.jpg` or `cover.webp` | The picture shown on the project's card, when you give it one. |
| `.gitignore`, `.gitattributes` | Git settings, written when you publish the project to a repository ([Source Control](source-control.md)): `.gitattributes` stores `assets/.blobs/` through Git Large File Storage, and `.gitignore` leaves out `layout.json` and temporary files. |

Haptic names the folder after the project when you create it. Create, rename and move assets in the Content Browser rather than in a file manager; it keeps references, open documents and [locks](source-control.md) up to date.

Thumbnails, compiled scripts and other caches are kept by the app outside the project folder and rebuilt when needed.

## Back up a project

1. Choose **Save All**. The backup uses the saved version of each document.
2. Open **Project Settings > Export** and choose **Export Project**.
3. Haptic prepares a ZIP of the whole project and saves it. See [Saving exported files](#saving-exported-files).

The backup includes every plugin and extension in the project, even disabled ones. It does not include game saves made in the editor. It also leaves out the project's Git repository data (the hidden `.git` folder with its history, or the `.git` file of a submodule or worktree), so a backup carries no commit history or remote settings; `.gitignore` and `.gitattributes` are included.

::: tip
**Export Project** makes an editable copy of the project. To make a playable game, use **Settings > Packaging** instead. See [Publishing](../publishing/index.md).
:::

## When an asset file can't be read

A project still opens when some of its `.hasset` files are damaged. Haptic leaves each such file out of the Content Browser, never changes or deletes it, and lists it in the **Output Log** with its path and the reason, for example:

- **The file is empty** or **ends inside its header**: the file was cut short, often by a crash or a full disk while it was being written. Restore it from a backup or from source control.
- **This file is a Git LFS pointer; fetch LFS files**: the project was cloned or pulled without Git LFS, so the file holds only a small text pointer to the real data. Fetch the LFS files (for example `git lfs pull`), then reopen the project.
- **Invalid .hasset header**: the file was edited outside Haptic or comes from another version of Haptic.

Until the file is fixed or removed, its folder can't be deleted or moved to a plugin from the Content Browser, so the file isn't lost unseen. Once the file is readable again, Haptic picks it up the next time it checks the project folder or when you reopen the project.

## When a rename or move is interrupted

Renaming or moving an asset writes the new file before it removes the old one. If Haptic closes in between, because the browser tab was closed, the device ran out of battery or the app lost its access to the folder, the next time you open the project on that device Haptic finishes the rename or move, or puts the asset back where it was. References to a Class follow it. The **Output Log** says what was done.

If you were moving several items at once, those that had not been moved yet stay where they were, and the **Output Log** says how many are in the new folder and how many are not. Move the rest again.

If both files were changed separately before you opened the project again, Haptic keeps both and names them in the **Output Log**. The Content Browser shows one of them until you remove the other from the project folder.

## Saving exported files

Project backups, game packages, themes, plugins, extensions, saves and profiler results all save the same way. Where the file goes depends on the device:

| Device | What happens |
| --- | --- |
| iPad and iPhone app | The share sheet opens. Choose **Save to Files** to keep the file, or send it with another app. |
| Safari on iPad and iPhone | The share sheet opens. If the file took a while to prepare, Safari downloads it instead; it is in the **Files** app under **Downloads**. |
| Desktop and Android apps | A save dialog asks where to save the file. |
| Other browsers | The browser downloads the file. |

A message then says what happened, such as **Project backup saved.**, **Project backup exported.** after the share sheet or, after a download, **Project backup downloaded. Check your downloads.** Closing the share sheet or save dialog saves nothing and is not an error.

## Import a project

| Platform | How |
| --- | --- |
| Web | In the Project Browser, choose **Open > Import ZIP** (up to 50 MB) or **Open > Import Folder** (up to 200 MB). Haptic copies the project into browser storage. If a project with that name exists, the copy gets a number. |
| iPad, iPhone, Android and desktop | Unzip the backup, then choose **Open** in the Project Browser and pick the folder. |

You can also turn a backup into a template: choose **Add Template** in the template list and pick the ZIP (up to 50 MB). New projects can then start from it.

An imported project, a template you add and a project made from a template leave out any Git repository data the ZIP or folder holds (every `.git` folder, with its history and remote settings), and start with [Source Control](source-control.md) **Off**. `.gitignore` and `.gitattributes` are kept. To share the copy through Git, publish it or clone it instead.

## In this section

- [Where Projects Live](storage.md): default storage on each platform, your own folders and reconnecting.
- [Plugins](plugins.md): bundles of assets and Classes you can enable per project.
- [Extensions](extensions.md): code tools for the editor, and game libraries and content for Play and packaged games.
- [Dialogue](dialogue.md): the bundled extension for branching conversations, and the Dialogue Player Class that runs them.
- [Source Control](source-control.md): clone, commit, pull and push with Git, and Git LFS file locking for teams.
