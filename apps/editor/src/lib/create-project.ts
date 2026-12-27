import { foldNameCase, safeProjectFolderName, type ProjectAppearance } from "@haptic/core";
import type { NewRepositoryRequest, PublishOutcome } from "../services/source-control-publish";
import type { NewProjectExecuteScriptReview } from "./engine-plugin-library";

// Descriptor + noun + head noun reads as a compound name in any combination,
// for example "Walnut Apple Sauce" or "Velvet Comet Parade".
const NAME_DESCRIPTORS = [
  "Amber", "Brass", "Cedar", "Copper", "Crimson", "Dusty", "Electric", "Fuzzy",
  "Golden", "Hidden", "Honey", "Lucky", "Maple", "Midnight", "Misty", "Neon",
  "Paper", "Quiet", "Rusty", "Silver", "Sunny", "Tiny", "Velvet", "Walnut",
] as const;
const NAME_NOUNS = [
  "Apple", "Badger", "Biscuit", "Button", "Cactus", "Comet", "Cricket",
  "Dragon", "Falcon", "Ferret", "Garden", "Lantern", "Meadow", "Otter",
  "Pebble", "Pepper", "Pickle", "Pixel", "Rabbit", "Rocket", "Thunder",
  "Tulip", "Turnip", "Waffle",
] as const;
const NAME_HEADS = [
  "Arcade", "Bakery", "Canyon", "Carnival", "Castle", "Club", "Express",
  "Factory", "Festival", "Harbor", "Island", "Junction", "Kingdom", "Market",
  "Parade", "Quest", "Rally", "Sauce", "Society", "Station", "Tavern",
  "Valley", "Voyage", "Workshop",
] as const;

function pick<T>(words: readonly T[], random: () => number): T {
  return words[Math.min(words.length - 1, Math.floor(random() * words.length))]!;
}

/** Random three-word project name that is free among `existingNames`. */
export function randomProjectName(
  existingNames: readonly string[],
  random: () => number = Math.random,
): string {
  let name = "";
  for (let attempt = 0; attempt < 24; attempt++) {
    name = [
      pick(NAME_DESCRIPTORS, random),
      pick(NAME_NOUNS, random),
      pick(NAME_HEADS, random),
    ].join(" ");
    if (!createProjectNameIssue(name, existingNames)) return name;
  }
  return freeProjectName(name, existingNames);
}

/** `name`, numbered when a listed project has it: `Game`, `Game 2`. */
export function freeProjectName(name: string, existingNames: readonly string[]): string {
  let free = name;
  for (let suffix = 2; createProjectNameIssue(free, existingNames) === "Name already exists."; suffix++) free = `${name} ${suffix}`;
  return free;
}

/** The name a new project keeps; its folder takes the safe one made from it (`safeProjectFolderName`). Empty when blank. */
export function normalizeProjectName(displayName: string): string {
  return displayName.trim();
}

export type CreateProjectNameIssue = "Name required." | "Name already exists.";

/** Validation copy for the Create Project name field. */
export function createProjectNameIssue(
  displayName: string,
  /** The folder names and the shown names of the projects in the list. */
  existingNames: readonly string[],
): CreateProjectNameIssue | null {
  // Names that give the same folder are the same: `Who` and `Who?`.
  const wanted = foldNameCase(safeProjectFolderName(displayName));
  if (!wanted) return "Name required.";
  const taken = existingNames.some((name) => foldNameCase(safeProjectFolderName(name)) === wanted);
  return taken ? "Name already exists." : null;
}

/** Built-in starters: Blank, Basic 3D (id `empty`), Basic 2D, and Feature Test. */
export const BUILT_IN_STARTER_KINDS = ["blank", "empty", "2d", "feature-test"] as const;

export type BuiltInStarterKind = (typeof BUILT_IN_STARTER_KINDS)[number];

export function isBuiltInStarterKind(id: string): id is BuiltInStarterKind {
  return (BUILT_IN_STARTER_KINDS as readonly string[]).includes(id);
}

/**
 * Whether Create Project offers Pixel Art Rendering for a template: Blank and Basic 3D, the starters with a 3D world
 * whose settings are the dialog's. Basic 2D draws sprites and tiles, Feature Test authors its own rendering (the mode
 * off, as its benchmark needs), and an imported template brings its own settings.
 */
export function offersPixelArtRendering(templateId: string): boolean {
  return templateId === "blank" || templateId === "empty";
}

/**
 * The broad steps of creating or opening a project, which the launcher card
 * names: `creating` the project's files, `source-control` (a Remote New
 * Project's repository, first commit and push) and `opening` it in the editor.
 */
export type LaunchPhase = "creating" | "source-control" | "opening";

/** Completed creation steps out of the steps the create has; the service ticks it as each step finishes. */
export type StepProgress = { advance(): void };

/**
 * A creation's progress: `total` steps, each worth the same, reported as a whole
 * percent that only rises (0 at the start, 100 once every step finished).
 */
export function createStepProgress(total: number, report?: (percent: number) => void): StepProgress {
  let done = 0;
  let reported = -1;
  const emit = () => {
    const percent = Math.floor((100 * done) / total);
    if (percent <= reported) return;
    reported = percent;
    report?.(percent);
  };
  emit();
  return {
    advance() {
      done = Math.min(total, done + 1);
      emit();
    },
  };
}

/**
 * The steps of creating a built-in starter, from `onProgress`'s first report to 100: attaching the
 * Engine Plugins and Extensions, preparing the folder, `scaffoldNewProject`'s steps (the scene and
 * project files, plugin defaults, the asset registry, then the starter's own assets), storing the
 * files and the create's end. Keep in step with `scaffoldNewProject` and `fillNewProject`.
 */
export function starterStepCount(kind: BuiltInStarterKind = "empty"): number {
  const withAssets = kind === "empty" || kind === "feature-test";
  return 4 + 4 + (withAssets ? 2 : 0) + (kind === "2d" || kind === "feature-test" ? 1 : 0);
}

/**
 * The steps of creating from a template: attaching plugins, preparing the folder, one per file
 * written, the plugin defaults, loading the project and the create's end.
 */
export function templateStepCount(fileCount: number): number {
  return 5 + fileCount;
}

export type CreateProjectOptions = {
  /** Remote: once the project opens, publish it to this new repository, as Project Settings' Publish does. */
  repository?: NewRepositoryRequest;
  /** Reports each step for the launcher card. */
  onPhase?: (phase: LaunchPhase) => void;
  /** Reports the creation's progress as a whole percent, 0 first and then only higher; 100 when the project is created, before `onPhase("opening")`. */
  onProgress?: (percent: number) => void;
  appearance?: ProjectAppearance;
  /** Native only: pick an external folder, then scaffold into it. */
  pickFolder?: boolean;
  /** Built-in starter; omitted creates Basic 3D. */
  kind?: BuiltInStarterKind;
  renderWidth?: number;
  renderHeight?: number;
  blackBars?: boolean;
  /** Pixel Art Optimized (`pixelArtProjectSettings`). */
  pixelArt?: boolean;
  /** Pixel Art Rendering (`pixelArtRenderingSettings`), for the templates `offersPixelArtRendering` names. */
  pixelArtRendering?: boolean;
  /** Native Resolution Scene Layers (`RenderProjectSettings.nativeResolutionSceneLayers`); off when missing. */
  nativeResolutionSceneLayers?: boolean;
  /**
   * Asks whether the project includes the Engine Plugins library's plugins (not bundled with Haptic)
   * that hold Execute Script; omitted (no UI to ask with), they are left out.
   */
  reviewExecuteScript?: NewProjectExecuteScriptReview;
};

/**
 * Whether a Remote New Project must be created in App Documents: on iOS and
 * Android Haptic's Git cannot run in a chosen folder, which another Git app
 * syncs (`other-git-client`). Desktop adopts any folder it publishes.
 */
export function remoteNeedsAppStorage(hostPlatform: string): boolean {
  return hostPlatform === "ios" || hostPlatform === "android";
}

/**
 * What a New Project did: `created` a project and opened it, `opened` the
 * project a picked folder already held, or nothing (`refused`, by a session
 * that would not close).
 */
export type CreateProjectOutcome = "created" | "opened" | "refused";

/**
 * A Remote New Project's last step, once its project is open: publishes it to
 * the new repository with `publish` (Publish to a new repository, as Project
 * Settings' Publish does), naming the step first. Only a project this create
 * made is published. Resolves to why the project stayed Local, for the
 * editor to show, or null: an Integrated project whose push failed shows that
 * in the status bar instead. Never rejects, as the project is already open.
 */
export async function publishCreatedProject(
  outcome: CreateProjectOutcome,
  options: CreateProjectOptions | undefined,
  publish: (repository: NewRepositoryRequest) => Promise<PublishOutcome>,
): Promise<string | null> {
  const repository = options?.repository;
  if (!repository || outcome === "refused") return null;
  if (outcome === "opened") return "The folder you chose already had a project, so Haptic opened it and created no repository.";
  options.onPhase?.("source-control");
  try {
    const published = await publish(repository);
    return published.status === "local" ? published.message : null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
