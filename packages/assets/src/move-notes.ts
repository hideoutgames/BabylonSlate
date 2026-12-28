import { codeSourcePathFor, foldNameCase, isCodeAssetPath, isStorageNotFound, type ProjectStorage } from "@haptic/core";
import { sha256Hex } from "./bytes";
import { derivedDataRoot } from "./derived-data";
import { newAssetGuid } from "./guid";
import { HASSET_PREFIX_BYTES, readHassetHeader, readHassetHeaderLength } from "./hasset";
import { copyStorageTree, filesIn, moveBackupPath, moveStorageFile } from "./storage-move";

/** One asset's or folder's move. */
export type FileMove = {
  /** The asset or folder, as the Content Browser shows it. */
  name: string;
  from: string;
  to: string;
  /** It failed, and storage refused to take the copy back: settled, it is undone where it could be either. */
  undo?: true;
} & (
  /** `digests`: of the file before and after a rename, which writes another header; a move leaves its bytes as they are. */
  | { kind: "asset"; guid: string; digests?: { from: string; to: string } }
  | { kind: "folder" }
);
/** The rename of a Class for every asset that names it by its id: `from` before the rename, `to` after it. */
export type ClassMove = { kind: "class"; guid: string; name: string; from: string; to: string };
/** Several moves into one folder, made one after another. */
type SelectionMove = { kind: "selection"; moves: FileMove[] };

/**
 * What runs, noted in the derived data until it ends. A page or an app that goes meanwhile leaves the note, and the
 * project's next open settles what it left on disk (`settleMove`).
 */
type Noted = {
  id: string;
  /** The project folder it ran in: another copy of the project has the same guid, and the same derived data. */
  folderId: string;
};
export type FileMoveNote = FileMove & Noted;
export type ClassNote = ClassMove & Noted;
type SelectionNote = SelectionMove & Noted;
type MoveNote = FileMoveNote | ClassNote | SelectionNote;

/** What an open found of a note. */
export interface SettledMove {
  /** For the Output Log; null when nothing is worth saying. */
  message: string | null;
  /** The note stays: both files are whole and neither is what the move left, so the user has to choose. */
  twice?: true;
  /** Neither file is there any more. */
  gone?: true;
}

/** The notes of one open project, in the derived data. */
export class MoveNotes {
  private readonly derived: ProjectStorage;
  private readonly projectGuid: string;
  private readonly folder: string;
  private readonly folderId: string;
  /** Moves of this session, which no open may settle while they run (Reload Project). */
  private readonly running = new Set<string>();
  /** The selections that move now, whose note tells of each of their moves; `left` are those it goes on telling of. */
  private readonly selections = new Set<{ note: SelectionNote; left: FileMove[] }>();

  constructor(derived: ProjectStorage, projectGuid: string, folderId: string) {
    this.derived = derived;
    this.projectGuid = projectGuid;
    this.folder = `${derivedDataRoot(projectGuid)}/moves`;
    this.folderId = folderId;
  }

  isOf(projectGuid: string, folderId: string): boolean { return projectGuid === this.projectGuid && folderId === this.folderId; }

  private path(id: string): string { return `${this.folder}/${id}.json`; }

  /**
   * Runs `work`, given the note's id, while the note says it does. A note that cannot be written keeps no move from
   * being made. It stays when storage refuses what is left to clear up: beside a move that was made, or that failed.
   */
  async during<T>(storage: ProjectStorage, move: FileMove, work: (id: string) => Promise<T>): Promise<T> {
    const selection = [...this.selections].find(({ note }) => note.moves.some((other) => sameMove(other, move)));
    if (selection) return this.duringOne(selection, storage, move, work);
    await this.strike(move);
    const note: FileMoveNote = { ...move, id: newAssetGuid(), folderId: this.folderId };
    this.running.add(note.id);
    let left = false;
    try {
      await this.write(note);
      const result = await work(note.id);
      left = await leavesFiles(storage, note).catch(() => true);
      return result;
    } catch (error) {
      const failed = { ...note, undo: true } as const;
      left = await settleMove(storage, failed).then(({ twice }) => twice === true, () => true);
      if (left) await this.write(failed);
      throw error;
    } finally {
      if (!left) await this.drop(note.id);
      this.running.delete(note.id);
    }
  }

  /**
   * Runs `work`, which makes `moves` one after another (`during`), while one note tells of them all: writing a note
   * takes about as long as moving a small file. An open settles each on its own, whether it was made, begun or neither.
   */
  async duringSelection<T>(moves: readonly FileMove[], work: () => Promise<T>): Promise<T> {
    const selection = { note: { kind: "selection" as const, moves: [...moves], id: newAssetGuid(), folderId: this.folderId }, left: [] as FileMove[] };
    const { id } = selection.note;
    this.running.add(id);
    this.selections.add(selection);
    try {
      await this.write(selection.note);
      return await work();
    } finally {
      this.selections.delete(selection);
      if (selection.left.length > 0) await this.write({ ...selection.note, moves: selection.left });
      else await this.drop(id);
      this.running.delete(id);
    }
  }

  /** One move of a selection, which its note tells of already. */
  private async duringOne<T>(selection: { note: SelectionNote; left: FileMove[] }, storage: ProjectStorage, move: FileMove, work: (id: string) => Promise<T>): Promise<T> {
    const { id, folderId, moves } = selection.note;
    try {
      const result = await work(id);
      if (await leavesFiles(storage, { ...move, id, folderId }).catch(() => true)) selection.left.push(move);
      return result;
    } catch (error) {
      const failed = { ...move, undo: true } as const;
      if (await settleMove(storage, { ...failed, id, folderId }).then(({ twice }) => twice === true, () => true)) {
        selection.left.push(failed);
        selection.note = { ...selection.note, moves: moves.map((other) => sameMove(other, move) ? failed : other) };
        await this.write(selection.note);
      }
      throw error;
    }
  }

  /** Takes out of the running selections' notes what `move`, which is none of theirs, puts elsewhere first. */
  private async strike(move: FileMove): Promise<void> {
    const inside = (path: string) => path === move.from || path.startsWith(`${move.from}/`);
    for (const selection of this.selections) {
      const moves = selection.note.moves.filter((other) =>
        !(move.kind === "asset" && other.kind === "asset" && other.guid === move.guid) && !inside(other.from) && !inside(other.to));
      if (moves.length === selection.note.moves.length) continue;
      selection.note = { ...selection.note, moves };
      await this.write(selection.note);
    }
  }

  /**
   * Runs the rename of a Class and of every reference to its id while a note says so. It stays when `work` fails and
   * `restored` says that it could not put every file back.
   */
  async duringClassRename<T>(rename: ClassMove, work: () => Promise<T>, restored: (error: unknown) => boolean): Promise<T> {
    const note: ClassNote = { ...rename, id: newAssetGuid(), folderId: this.folderId };
    this.running.add(note.id);
    let left = false;
    try {
      await this.write(note);
      return await work();
    } catch (error) {
      left = !restored(error);
      throw error;
    } finally {
      if (!left) await this.drop(note.id);
      this.running.delete(note.id);
    }
  }

  private async write(note: MoveNote): Promise<void> {
    try { await this.derived.writeText(this.path(note.id), JSON.stringify(note)); }
    catch { /* The move goes on without what an open could settle it by. */ }
  }

  async drop(id: string): Promise<void> {
    try { await this.derived.remove(this.path(id)); }
    catch { /* The next open finds the move settled, and drops it then. */ }
  }

  /**
   * Settles the moves of files that a page that is gone left, before the project's files are scanned. The Classes whose
   * rename it left are for whoever can rewrite the assets that name them, and `drop` their notes then.
   */
  async settle(storage: ProjectStorage): Promise<{ settled: SettledMove[]; classes: ClassNote[] }> {
    const settled: SettledMove[] = [], classes: ClassNote[] = [];
    for (const note of await this.left()) {
      // The project was closed meanwhile: the same storage may hold another by now.
      if (storage.getCurrentFolder()?.id !== this.folderId) break;
      if (note.kind === "class") { classes.push(note); continue; }
      if (note.kind === "selection") { settled.push(...await this.settleSelection(storage, note)); continue; }
      try {
        const result = await settleMove(storage, note);
        if (!result.twice) await this.drop(note.id);
        settled.push(result);
      } catch (error) { settled.push(unfinished(note, error)); }
    }
    return { settled, classes };
  }

  /** Settles each move of a selection as if it had a note of its own, and says in one line how far the selection came. */
  private async settleSelection(storage: ProjectStorage, note: SelectionNote): Promise<SettledMove[]> {
    const said: SettledMove[] = [], left: FileMove[] = [], cut: SettledMove[] = [];
    let there = 0, still = 0;
    for (const move of note.moves) {
      if (storage.getCurrentFolder()?.id !== this.folderId) return said;
      try {
        const result = await settleMove(storage, { ...move, id: note.id, folderId: note.folderId });
        if (result.twice) left.push(move);
        if (result.twice || result.gone) { said.push(result); continue; }
        if (result.message) cut.push(result);
        if (await storage.exists(move.from)) still++;
        else there++;
      } catch (error) {
        left.push(move);
        said.push(unfinished(move, error));
      }
    }
    if (left.length > 0) await this.write({ ...note, moves: left });
    else await this.drop(note.id);
    const folder = note.moves[0]!.to.slice(0, note.moves[0]!.to.lastIndexOf("/")), are = (count: number) => `${count} ${count === 1 ? "is" : "are"}`;
    if (there > 0 && still > 0) said.unshift({ message: `Moving ${note.moves.length} items to ${folder} had been cut short: ${are(there)} there, and ${are(still)} still where ${still === 1 ? "it was" : "they were"}.` });
    else said.unshift(...cut);
    return said;
  }

  /** The notes of this project folder that no move of this session is behind, oldest first as far as storage tells. */
  private async left(): Promise<MoveNote[]> {
    let entries;
    try { entries = await this.derived.readdir(this.folder); }
    catch (error) {
      if (isStorageNotFound(error)) return [];
      throw error;
    }
    const notes: Array<{ note: MoveNote; at: number }> = [];
    for (const { name, isDir, mtime } of entries) {
      if (isDir || !name.endsWith(".json")) continue;
      let note: MoveNote | null = null;
      try { note = JSON.parse(await this.derived.readText(`${this.folder}/${name}`)) as MoveNote; }
      catch { /* Cut short itself, so its move never began. */ }
      if (note?.id === undefined || (note.kind === "selection" ? !note.moves?.length : !note.from || !note.to)) await this.drop(name.slice(0, -".json".length));
      else if (note.folderId === this.folderId && !this.running.has(note.id)) notes.push({ note, at: mtime ?? 0 });
    }
    return notes.sort((a, b) => a.at - b.at).map(({ note }) => note);
  }
}

async function readOrNull(storage: ProjectStorage, path: string): Promise<Uint8Array | null> {
  try { return await storage.readBinary(path); }
  catch (error) {
    if (isStorageNotFound(error)) return null;
    throw error;
  }
}

const sameMove = (a: FileMove, b: FileMove) => a.kind === b.kind && a.from === b.from && a.to === b.to && !(a.kind === "asset" && b.kind === "asset" && (a.guid !== b.guid || a.digests || b.digests));

/** Whether `part` is a write of `whole` that was cut short, or all of it. */
const startsWith = (whole: Uint8Array, part: Uint8Array) => part.byteLength <= whole.byteLength && part.every((byte, index) => byte === whole[index]);

/** The guid of an asset file that has every byte its header says it has; null for any other. */
function wholeAsset(bytes: Uint8Array | null): string | null {
  if (!bytes) return null;
  try {
    const header = readHassetHeader(bytes), payload = HASSET_PREFIX_BYTES + readHassetHeaderLength(bytes);
    const whole = header.chunks.every(({ locator }) => !("inline" in locator) || payload + locator.inline.offset + locator.inline.length <= bytes.byteLength);
    return whole ? header.guid : null;
  } catch { return null; }
}

/**
 * Finishes or undoes the move `note` tells of, by what is on disk: the note says where to look. Two whole files are the
 * ones the move left while they are the same, or for a rename while they are the ones its digests tell of. The place it
 * moved to was free when it began, so a renamed asset's file there that is not whole is its own, and a moved one's when
 * it is the start of the old file. Nothing else is removed but what a whole file holds in full, or the start of one. Done
 * again, also after being cut short itself, it comes to the same.
 */
export async function settleMove(storage: ProjectStorage, note: FileMoveNote): Promise<SettledMove> {
  if (foldNameCase(note.from) === foldNameCase(note.to)) return settleCaseOnlyMove(storage, note);
  return note.kind === "asset" ? settleAsset(storage, note) : settleFolder(storage, note);
}

/** Where a Code asset's `.ts` goes with it; null for a move of anything else. */
function movedSource(note: FileMoveNote): { from: string; to: string } | null {
  return note.kind === "asset" && isCodeAssetPath(note.from) && isCodeAssetPath(note.to) ? { from: codeSourcePathFor(note.from), to: codeSourcePathFor(note.to) } : null;
}

/** Whether a move that was made could not remove its own last traces, which do not make it fail. */
async function leavesFiles(storage: ProjectStorage, note: FileMoveNote): Promise<boolean> {
  const sources = movedSource(note);
  if (foldNameCase(note.from) !== foldNameCase(note.to)) return sources !== null && storage.exists(sources.from);
  return await storage.exists(moveBackupPath(note.from, note.id)) || (sources !== null && storage.exists(moveBackupPath(sources.from, note.id)));
}

const finished = (note: FileMove): SettledMove => ({ message: `Finished moving "${note.name}" to ${note.to}, which had been cut short.` });
const undone = (note: FileMove): SettledMove => ({ message: `Moving "${note.name}" to ${note.to} had been cut short; it is still at ${note.from}.` });
const both = (note: FileMove): SettledMove => ({
  message: `Moving "${note.name}" had been cut short, and ${note.kind === "folder" ? "both folders hold files that are not the same" : "both of its files are whole but not the same"}, so nothing was removed: ${note.from} and ${note.to}. Only one copy is shown until you remove the other.`,
  twice: true,
});
const gone = (note: FileMove): SettledMove => ({ message: `Moving "${note.name}" had been cut short, and it is at neither ${note.from} nor ${note.to} any more.`, gone: true });
const unfinished = (note: FileMove, error: unknown): SettledMove => ({ message: `Moving "${note.name}" to ${note.to} had been cut short, and could not be finished: ${error instanceof Error ? error.message : String(error)}` });

async function settleAsset(storage: ProjectStorage, note: Extract<FileMoveNote, { kind: "asset" }>): Promise<SettledMove> {
  const from = await readOrNull(storage, note.from), to = await readOrNull(storage, note.to);
  const moved = wholeAsset(to) === note.guid;
  if (wholeAsset(from) !== note.guid) {
    if (!moved) return gone(note);
    // What stands at the old place is another file by now.
    return await settleCompanion(storage, note.to, note.from) ? finished(note) : { message: null };
  }
  // Both are whole: the move was cut short between its last two steps, unless one of them has been written since.
  const { digests } = note;
  if (moved && !(digests ? await sha256Hex(from!) === digests.from && await sha256Hex(to!) === digests.to : from!.byteLength === to!.byteLength && startsWith(from!, to!))) {
    return both(note);
  }
  if (moved && !note.undo) {
    await storage.remove(note.from);
    await settleCompanion(storage, note.to, note.from);
    return finished(note);
  }
  const left = to !== null && (moved || (wholeAsset(to) === null && (digests !== undefined || startsWith(from!, to))));
  if (left) await storage.remove(note.to);
  const source = await settleCompanion(storage, note.from, note.to);
  return left || source ? undone(note) : { message: null };
}

/** Leaves the asset at `asset` with its `.ts`, and none where the move left or put another; whether there was one. */
async function settleCompanion(storage: ProjectStorage, asset: string, other: string): Promise<boolean> {
  if (!isCodeAssetPath(asset) || !isCodeAssetPath(other)) return false;
  const kept = codeSourcePathFor(asset), stray = codeSourcePathFor(other);
  const left = await readOrNull(storage, stray);
  if (!left) return false;
  const source = await readOrNull(storage, kept);
  if (!source) await storage.writeBinary(kept, left);
  // Edited since, it is the user's own.
  else if (!startsWith(source, left)) return false;
  await storage.remove(stray);
  return true;
}

async function folderFiles(storage: ProjectStorage, folder: string): Promise<string[]> {
  try { return await filesIn(storage, folder); }
  catch (error) {
    if (isStorageNotFound(error)) return [];
    throw error;
  }
}

async function settleFolder(storage: ProjectStorage, note: Extract<FileMoveNote, { kind: "folder" }>): Promise<SettledMove> {
  const old = await folderFiles(storage, note.from), moved = await folderFiles(storage, note.to);
  const inOld = new Set(old), inMoved = new Set(moved);
  const read = (folder: string, file: string) => storage.readBinary(`${folder}/${file}`);
  // The old folder is removed only once every file of it is in the new one: with one missing there it is still whole.
  let undo = moved.every((file) => inOld.has(file)) && old.some((file) => !inMoved.has(file));
  if (!undo && moved.every((file) => inOld.has(file)) && old.length > 0) {
    let whole = true;
    for (const file of old) if ((await read(note.to, file)).byteLength < (await read(note.from, file)).byteLength) whole = false;
    undo = note.undo === true || !whole;
  }
  if (old.length === 0 && moved.length === 0) {
    const [hadOld, hadMoved] = [await storage.exists(note.from), await storage.exists(note.to)];
    if (hadOld && hadMoved) await storage.remove(note.undo ? note.to : note.from);
    return hadOld || hadMoved ? { message: null } : gone(note);
  }
  const [kept, stray, files] = undo ? [note.from, note.to, moved] : [note.to, note.from, old];
  let twice = false;
  for (const file of files) {
    const left = await read(stray, file), other = (undo ? inOld : inMoved).has(file) ? await read(kept, file) : null;
    if (!other) await storage.writeBinary(`${kept}/${file}`, left);
    else if (!startsWith(other, left)) { twice = true; continue; }
    await storage.remove(`${stray}/${file}`);
  }
  if (twice) return both(note);
  if (!undo && !(await storage.exists(note.from))) return { message: null };
  // Its empty folders too, which the copy has had since before the first file went.
  const strays = undo ? await storage.exists(note.to) : true;
  if (strays) await storage.remove(stray);
  return !undo ? finished(note) : strays ? undone(note) : { message: null };
}

/**
 * A name that changes only in letter case is the same file on macOS, Windows and iOS disks: the move first copies it to
 * a hidden backup beside it, then removes and writes it. Whatever is missing now comes back from there.
 */
async function settleCaseOnlyMove(storage: ProjectStorage, note: FileMoveNote): Promise<SettledMove> {
  let restored = false;
  const sources = movedSource(note), paths = [note, ...sources ? [sources] : []];
  for (const { from, to } of paths) {
    const backup = moveBackupPath(from, note.id);
    if (!(await storage.exists(backup))) continue;
    if (note.kind === "asset") {
      if (!(await storage.exists(from)) && !(await storage.exists(to))) {
        await storage.writeBinary(from, await storage.readBinary(backup));
        restored = true;
      }
    } else {
      const place = await storage.exists(from) ? from : to;
      const there = new Set(await folderFiles(storage, place));
      if ((await filesIn(storage, backup)).some((file) => !there.has(file))) {
        await copyStorageTree(storage, backup, place, storage, (relative) => there.has(relative));
        restored = true;
      }
    }
    await storage.remove(backup);
  }
  if (sources) await spellCompanion(storage, note);
  return { message: restored ? `Renaming "${note.name}" to ${note.to} had been cut short; its files are back.` : null };
}

/** Gives a Code asset's `.ts` the spelling its asset has: it is renamed first, and the move can have ended between the two. */
async function spellCompanion(storage: ProjectStorage, note: FileMoveNote): Promise<void> {
  const slash = note.to.lastIndexOf("/"), folder = note.to.slice(0, slash);
  const names = (await storage.readdir(folder)).map(({ name }) => name);
  const spelled = (name: string) => names.find((other) => foldNameCase(other) === foldNameCase(name));
  const asset = spelled(note.to.slice(slash + 1)), source = spelled(codeSourcePathFor(note.to).slice(slash + 1));
  if (!asset || !source || source === codeSourcePathFor(asset)) return;
  const from = `${folder}/${source}`, bytes = await storage.readBinary(from);
  await moveStorageFile(storage, from, codeSourcePathFor(`${folder}/${asset}`), bytes, bytes, note.id);
}
